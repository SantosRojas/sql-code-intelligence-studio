using System.Collections;
using System.Collections.Concurrent;
using System.Linq.Expressions;
using System.Reflection;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

internal static class AstReflectionHelper
{
    internal static readonly HashSet<string> EmptyCteSet = new(StringComparer.OrdinalIgnoreCase);

    private static readonly ConcurrentDictionary<Type, ChildPropertyAccessor[]> ChildPropertiesCache = new();
    private static readonly ConcurrentDictionary<(Type Type, string PropertyName), Func<object, object?>?> NamedPropertyGetterCache = new();

    public static void AppendChildren(TSqlFragment fragment, List<TSqlFragment> destination)
    {
        var accessors = ChildPropertiesCache.GetOrAdd(fragment.GetType(), ComputeChildAccessors);
        for (var i = 0; i < accessors.Length; i++)
        {
            var accessor = accessors[i];
            object? value;
            try
            {
                value = accessor.Getter(fragment);
            }
            catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
            {
                continue;
            }

            if (value is null)
                continue;

            if (accessor.IsSingleFragment)
            {
                if (value is TSqlFragment child)
                    destination.Add(child);
                continue;
            }

            if (value is IList list)
            {
                for (var j = 0; j < list.Count; j++)
                {
                    if (list[j] is TSqlFragment itemFragment)
                        destination.Add(itemFragment);
                }
            }
            else if (value is IEnumerable enumerable)
            {
                foreach (var item in enumerable)
                {
                    if (item is TSqlFragment itemFragment)
                        destination.Add(itemFragment);
                }
            }
        }
    }

    public static object? GetPropertyValue(object? instance, string propertyName)
    {
        if (instance is null || string.IsNullOrEmpty(propertyName))
            return null;

        var getter = NamedPropertyGetterCache.GetOrAdd(
            (instance.GetType(), propertyName),
            static key =>
            {
                var property = key.Type.GetProperty(key.PropertyName, BindingFlags.Public | BindingFlags.Instance);
                return property is null ? null : CompileGetter(key.Type, property);
            });

        if (getter is null)
            return null;

        try
        {
            return getter(instance);
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
        {
            return null;
        }
    }

    public static TSqlFragment? GetPropertyFragment(TSqlFragment? fragment, string propertyName) =>
        GetPropertyValue(fragment, propertyName) as TSqlFragment;

    public static T? FindFirstDescendant<T>(TSqlFragment root)
        where T : TSqlFragment
    {
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<TSqlFragment>();
        var childrenBuffer = new List<TSqlFragment>(8);
        stack.Push(root);

        while (stack.Count > 0)
        {
            var current = stack.Pop();
            if (!visited.Add(current))
                continue;

            if (current is T matched)
                return matched;

            childrenBuffer.Clear();
            AppendChildren(current, childrenBuffer);
            for (var i = childrenBuffer.Count - 1; i >= 0; i--)
                stack.Push(childrenBuffer[i]);
        }

        return null;
    }

    public static List<string> ReadSchemaObjectParts(MultiPartIdentifier? identifier)
    {
        var identifiers = identifier?.Identifiers;
        if (identifiers is null || identifiers.Count == 0)
            return [];

        var parts = new List<string>(identifiers.Count);
        for (var i = 0; i < identifiers.Count; i++)
        {
            var value = identifiers[i]?.Value;
            if (!string.IsNullOrWhiteSpace(value))
                parts.Add(value);
        }

        return parts;
    }

    public static string? ReadSchemaObjectName(MultiPartIdentifier? identifier)
    {
        var parts = ReadSchemaObjectParts(identifier);
        return parts.Count == 0 ? null : string.Join('.', parts);
    }

    public static SchemaObjectName? ReadExecuteSchemaObject(ExecuteStatement statement)
    {
        if (statement.ExecuteSpecification?.ExecutableEntity is ExecutableProcedureReference
            {
                ProcedureReference.ProcedureReference.Name: { } procedureName
            })
        {
            return procedureName;
        }

        return FindFirstDescendant<SchemaObjectName>(statement);
    }

    public static HashSet<string> ExtractStatementCteNames(TSqlStatement statement)
    {
        if (statement is not StatementWithCtesAndXmlNamespaces withCtes)
            return EmptyCteSet;

        var ctes = withCtes.WithCtesAndXmlNamespaces?.CommonTableExpressions;
        if (ctes is null || ctes.Count == 0)
            return EmptyCteSet;

        var names = new HashSet<string>(ctes.Count, StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < ctes.Count; i++)
        {
            var value = ctes[i]?.ExpressionName?.Value;
            if (!string.IsNullOrWhiteSpace(value))
                names.Add(value);
        }

        return names.Count == 0 ? EmptyCteSet : names;
    }

    private static ChildPropertyAccessor[] ComputeChildAccessors(Type type)
    {
        var properties = type.GetProperties(BindingFlags.Public | BindingFlags.Instance);
        var result = new List<ChildPropertyAccessor>(properties.Length);

        for (var i = 0; i < properties.Length; i++)
        {
            var property = properties[i];
            if (!property.CanRead ||
                property.GetIndexParameters().Length != 0 ||
                property.Name is "ScriptTokenStream" or "FirstTokenIndex" or "LastTokenIndex")
            {
                continue;
            }

            var propertyType = property.PropertyType;
            var getter = CompileGetter(type, property);
            if (getter is null)
                continue;

            if (typeof(TSqlFragment).IsAssignableFrom(propertyType))
            {
                result.Add(new ChildPropertyAccessor(getter, IsSingleFragment: true));
                continue;
            }

            if (propertyType != typeof(string) &&
                typeof(IEnumerable).IsAssignableFrom(propertyType) &&
                CanContainFragments(propertyType))
            {
                result.Add(new ChildPropertyAccessor(getter, IsSingleFragment: false));
            }
        }

        return result.Count == 0 ? [] : [.. result];
    }

    private static Func<object, object?>? CompileGetter(Type type, PropertyInfo property)
    {
        if (!property.CanRead || property.GetIndexParameters().Length != 0)
            return null;

        try
        {
            var instance = Expression.Parameter(typeof(object), "instance");
            var access = Expression.Property(Expression.Convert(instance, type), property);
            var boxed = Expression.Convert(access, typeof(object));
            return Expression.Lambda<Func<object, object?>>(boxed, instance).Compile();
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
        {
            return null;
        }
    }

    private static bool CanContainFragments(Type enumerableType)
    {
        if (enumerableType.IsArray)
        {
            var elementType = enumerableType.GetElementType();
            return elementType is not null &&
                   (typeof(TSqlFragment).IsAssignableFrom(elementType) ||
                    elementType.IsAssignableFrom(typeof(TSqlFragment)));
        }

        if (enumerableType.IsGenericType)
        {
            var genericDef = enumerableType.GetGenericTypeDefinition();
            if (genericDef == typeof(IList<>) ||
                genericDef == typeof(List<>) ||
                genericDef == typeof(ICollection<>) ||
                genericDef == typeof(IReadOnlyList<>) ||
                genericDef == typeof(IEnumerable<>))
            {
                var arg = enumerableType.GetGenericArguments()[0];
                return typeof(TSqlFragment).IsAssignableFrom(arg) ||
                       arg.IsAssignableFrom(typeof(TSqlFragment));
            }
        }

        foreach (var iface in enumerableType.GetInterfaces())
        {
            if (iface.IsGenericType && iface.GetGenericTypeDefinition() == typeof(IEnumerable<>))
            {
                var arg = iface.GetGenericArguments()[0];
                return typeof(TSqlFragment).IsAssignableFrom(arg) ||
                       arg.IsAssignableFrom(typeof(TSqlFragment));
            }
        }

        return true;
    }

    private readonly record struct ChildPropertyAccessor(Func<object, object?> Getter, bool IsSingleFragment);
}
