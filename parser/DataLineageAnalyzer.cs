using System.Collections;
using System.Reflection;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

/// <summary>
/// Builds a conservative, syntax-based data-lineage view. It does not execute SQL
/// and never claims that a syntactic source-to-target relationship was exercised.
/// </summary>
public static class DataLineageAnalyzer
{
    private static readonly HashSet<string> TableReferenceKinds = new(StringComparer.Ordinal)
    {
        "NamedTableReference",
        "SchemaObjectFunctionTableReference"
    };

    public static DataLineage Analyze(TSqlFragment root)
    {
        var scopedFragments = EnumerateWithCteScope(root).ToArray();
        var nodes = new Dictionary<string, LineageNode>(StringComparer.OrdinalIgnoreCase);
        var edges = new Dictionary<string, LineageEdge>(StringComparer.OrdinalIgnoreCase);
        var notes = new List<string>();
        var isComplete = true;

        foreach (var scoped in scopedFragments.Where(item => TableReferenceKinds.Contains(item.Fragment.GetType().Name)))
        {
            var fragment = scoped.Fragment;
            var name = ReadObjectName(fragment);
            if (!string.IsNullOrWhiteSpace(name) && !IsCommonTableExpressionReference(fragment, name, scoped.CteNames))
                AddNode(nodes, name, fragment.GetType().Name == "SchemaObjectFunctionTableReference" ? "function" : "source", fragment.StartLine);
        }

        foreach (var scoped in scopedFragments)
        {
            var statement = scoped.Fragment;
            var commonTableExpressions = scoped.CteNames;
            var typeName = statement.GetType().Name;
            var operation = typeName switch
            {
                "InsertStatement" => "INSERT",
                "UpdateStatement" => "UPDATE",
                "DeleteStatement" => "DELETE",
                "MergeStatement" => "MERGE",
                _ => null
            };

            if (operation is not null)
            {
                var target = ReadDmlTarget(statement, typeName);
                if (target is null)
                {
                    isComplete = false;
                    notes.Add($"No se pudo identificar el destino de una instrucción {operation} en la línea {Math.Max(1, statement.StartLine)}.");
                    continue;
                }

                var targetName = ReadObjectName(target);
                if (string.IsNullOrWhiteSpace(targetName))
                {
                    isComplete = false;
                    notes.Add($"El destino de {operation} en la línea {Math.Max(1, statement.StartLine)} no tiene un nombre estático resoluble.");
                    continue;
                }

                AddNode(nodes, targetName, "target", target.StartLine);
                // INSERT ... EXEC models its source as InsertSpecification.ExecuteInsertSource,
                // not as a descendant ExecuteStatement; check both shapes.
                if (operation == "INSERT" && Enumerate(statement).Any(item => item.GetType().Name is "ExecuteStatement" or "ExecuteInsertSource"))
                {
                    isComplete = false;
                    notes.Add($"INSERT EXEC en la línea {Math.Max(1, statement.StartLine)} ejecuta un procedimiento cuyo origen de datos no se infiere en esta versión.");
                }
                var sources = EnumerateWithCteScope(statement, commonTableExpressions)
                    .Select(item => item.Fragment)
                    .Where(item => TableReferenceKinds.Contains(item.GetType().Name) && !ReferenceEquals(item, target))
                    .Select(item => new { Fragment = item, Name = ReadObjectName(item) ?? string.Empty })
                    .Where(item => item.Name.Length > 0 && !IsCommonTableExpressionReference(item.Fragment, item.Name, commonTableExpressions))
                    .GroupBy(item => Normalize(item.Name), StringComparer.OrdinalIgnoreCase)
                    .Select(group => group.First());

                foreach (var source in sources)
                {
                    AddNode(nodes, source.Name, source.Fragment.GetType().Name == "SchemaObjectFunctionTableReference" ? "function" : "source", source.Fragment.StartLine);
                    AddEdge(edges, source.Name, targetName, operation, Math.Max(1, statement.StartLine));
                }
                continue;
            }

            if (typeName is "CreateViewStatement" or "CreateOrAlterViewStatement")
            {
                var schemaObject = GetProperty(statement, "SchemaObjectName") as TSqlFragment;
                var targetName = schemaObject is null ? null : ReadObjectName(schemaObject);
                AddCreateTargetFlow(statement, targetName, "VIEW", nodes, edges, notes, ref isComplete, commonTableExpressions);
            }

            if (typeName == "QuerySpecification")
            {
                var into = GetProperty(statement, "Into") as TSqlFragment;
                var targetName = into is null ? null : ReadObjectName(into);
                if (!string.IsNullOrWhiteSpace(targetName))
                    AddCreateTargetFlow(statement, targetName, "SELECT INTO", nodes, edges, notes, ref isComplete, commonTableExpressions);
            }

            if (typeName == "ExecuteStatement")
            {
                var executeName = FindSchemaObject(statement) is { } executeObject
                    ? ReadObjectName(executeObject)
                    : null;
                var executorName = executeName?.Split('.').LastOrDefault();
                var isDynamicExecutor = executorName is null ||
                    executorName.Equals("sp_executesql", StringComparison.OrdinalIgnoreCase) ||
                    executorName.Equals("sp_prepexec", StringComparison.OrdinalIgnoreCase) ||
                    executorName.Equals("sp_prepare", StringComparison.OrdinalIgnoreCase) ||
                    executorName.Equals("sp_execute", StringComparison.OrdinalIgnoreCase);
                if (isDynamicExecutor)
                {
                    isComplete = false;
                    notes.Add($"Se detectó EXEC sin contenido estático resoluble en la línea {Math.Max(1, statement.StartLine)}; el SQL dinámico puede ocultar linaje.");
                }
                else
                {
                    isComplete = false;
                    notes.Add($"La llamada estática a {executeName} en la línea {Math.Max(1, statement.StartLine)} no incorpora todavía el linaje interno del procedimiento llamado.");
                }
            }
        }

        if (edges.Count == 0)
            notes.Add("No se identificaron relaciones estáticas origen-destino. Las referencias de lectura se conservan como nodos, pero un SELECT sin destino no implica una escritura.");

        return new DataLineage(
            nodes.Values.OrderBy(item => item.Name, StringComparer.OrdinalIgnoreCase).ToArray(),
            edges.Values.OrderBy(item => item.Line).ThenBy(item => item.Id, StringComparer.Ordinal).ToArray(),
            notes.Distinct(StringComparer.Ordinal).ToArray(),
            isComplete);
    }

    private static void AddCreateTargetFlow(
        TSqlFragment statement,
        string? targetName,
        string operation,
        IDictionary<string, LineageNode> nodes,
        IDictionary<string, LineageEdge> edges,
        ICollection<string> notes,
        ref bool isComplete,
        IReadOnlySet<string> commonTableExpressions)
    {
        if (string.IsNullOrWhiteSpace(targetName))
        {
            isComplete = false;
            notes.Add($"No se pudo identificar el objeto destino de {operation} en la línea {Math.Max(1, statement.StartLine)}.");
            return;
        }

        AddNode(nodes, targetName, "target", statement.StartLine);
        var sources = EnumerateWithCteScope(statement, commonTableExpressions)
            .Select(item => item.Fragment)
            .Where(item => TableReferenceKinds.Contains(item.GetType().Name))
            .Select(item => new { Fragment = item, Name = ReadObjectName(item) ?? string.Empty })
            .Where(item => item.Name.Length > 0 && !IsCommonTableExpressionReference(item.Fragment, item.Name, commonTableExpressions))
            .GroupBy(item => Normalize(item.Name), StringComparer.OrdinalIgnoreCase)
            .Select(group => group.First());

        foreach (var source in sources)
        {
            AddNode(nodes, source.Name, source.Fragment.GetType().Name == "SchemaObjectFunctionTableReference" ? "function" : "source", source.Fragment.StartLine);
            AddEdge(edges, source.Name, targetName, operation, Math.Max(1, statement.StartLine));
        }
    }

    private static TSqlFragment? ReadDmlTarget(TSqlFragment statement, string typeName)
    {
        var specificationName = typeName switch
        {
            "InsertStatement" => "InsertSpecification",
            "UpdateStatement" => "UpdateSpecification",
            "DeleteStatement" => "DeleteSpecification",
            "MergeStatement" => "MergeSpecification",
            _ => string.Empty
        };

        var specification = GetProperty(statement, specificationName) as TSqlFragment;
        return GetProperty(specification, "Target") as TSqlFragment;
    }

    private static bool IsCommonTableExpressionReference(
        TSqlFragment fragment,
        string name,
        IReadOnlySet<string> commonTableExpressions)
    {
        if (fragment.GetType().Name != "NamedTableReference")
            return false;
        var parts = name.Split('.');
        return parts.Length == 1 && commonTableExpressions.Contains(parts[0]);
    }

    private static void AddNode(IDictionary<string, LineageNode> nodes, string name, string kind, int line)
    {
        var normalized = Normalize(name);
        if (normalized.Length == 0)
            return;
        var id = $"data:{normalized}";
        if (!nodes.TryGetValue(id, out var existing))
        {
            nodes[id] = new LineageNode(id, name, kind, Math.Max(1, line));
            return;
        }

        // A single object may be both read and written. Preserve the stronger
        // target role so the UI does not color a write destination as a source.
        if (string.Equals(kind, "target", StringComparison.Ordinal) &&
            !string.Equals(existing.Kind, "target", StringComparison.Ordinal))
        {
            nodes[id] = existing with { Kind = "target", Line = Math.Max(1, line) };
        }
    }

    private static void AddEdge(IDictionary<string, LineageEdge> edges, string sourceName, string targetName, string operation, int line)
    {
        var source = $"data:{Normalize(sourceName)}";
        var target = $"data:{Normalize(targetName)}";
        if (string.Equals(source, target, StringComparison.OrdinalIgnoreCase))
            return;
        var id = $"{operation}:{source}->{target}:{line}";
        if (!edges.ContainsKey(id))
            edges[id] = new LineageEdge(id, source, target, operation, line);
    }

    private static string? ReadObjectName(TSqlFragment fragment)
    {
        var schemaObject = fragment.GetType().Name == "SchemaObjectName" ? fragment : FindSchemaObject(fragment);
        if (schemaObject is null)
            return null;

        if (GetProperty(schemaObject, "Identifiers") is not IEnumerable identifiers)
            return null;

        var parts = new List<string>();
        foreach (var identifier in identifiers)
        {
            if (identifier is null)
                continue;
            var value = GetProperty(identifier, "Value")?.ToString();
            if (!string.IsNullOrWhiteSpace(value))
                parts.Add(value);
        }
        return parts.Count == 0 ? null : string.Join(".", parts);
    }

    private static TSqlFragment? FindSchemaObject(TSqlFragment fragment) =>
        Enumerate(fragment).FirstOrDefault(item => item.GetType().Name == "SchemaObjectName");

    private static IReadOnlySet<string> CollectCommonTableExpressionNames(TSqlFragment root)
    {
        return Enumerate(root)
            .Where(item => item.GetType().Name == "CommonTableExpression")
            .Select(item => GetProperty(GetProperty(item, "ExpressionName"), "Value")?.ToString())
            .OfType<string>()
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    private static IEnumerable<(TSqlFragment Fragment, IReadOnlySet<string> CteNames)> EnumerateWithCteScope(
        TSqlFragment root,
        IReadOnlySet<string>? inheritedCtes = null)
    {
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<(TSqlFragment Fragment, IReadOnlySet<string> CteNames)>();
        stack.Push((root, inheritedCtes ?? new HashSet<string>(StringComparer.OrdinalIgnoreCase)));
        while (stack.Count > 0)
        {
            var (current, inherited) = stack.Pop();
            if (!visited.Add(current))
                continue;
            var currentScope = current is TSqlStatement
                ? CollectCommonTableExpressionNames(current)
                : inherited;
            yield return (current, currentScope);
            foreach (var child in GetChildren(current).Reverse())
                stack.Push((child, currentScope));
        }
    }

    private static IEnumerable<TSqlFragment> Enumerate(TSqlFragment root)
    {
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<TSqlFragment>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            var current = stack.Pop();
            if (!visited.Add(current))
                continue;
            yield return current;
            foreach (var child in GetChildren(current).Reverse())
                stack.Push(child);
        }
    }

    private static IEnumerable<TSqlFragment> GetChildren(TSqlFragment fragment)
    {
        foreach (var property in fragment.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (!property.CanRead || property.GetIndexParameters().Length != 0 ||
                property.Name is "ScriptTokenStream" or "FirstTokenIndex" or "LastTokenIndex")
                continue;

            object? value;
            try { value = property.GetValue(fragment); }
            catch (TargetInvocationException) { continue; }

            if (value is TSqlFragment child)
            {
                yield return child;
                continue;
            }

            if (value is IEnumerable enumerable && value is not string)
            {
                foreach (var item in enumerable)
                    if (item is TSqlFragment childItem)
                        yield return childItem;
            }
        }
    }

    private static object? GetProperty(object? instance, string name)
    {
        if (instance is null || string.IsNullOrEmpty(name))
            return null;
        try { return instance.GetType().GetProperty(name, BindingFlags.Public | BindingFlags.Instance)?.GetValue(instance); }
        catch (TargetInvocationException) { return null; }
    }

    // Lineage ids are machine keys: canonical lowercase so the same object referenced
    // with different casings yields one node (SQL Server object names are case-insensitive).
    // Display names keep the original casing.
    private static string Normalize(string name) =>
        string.Join(".", name.Split('.').Select(part => part.Trim().Trim('[', ']', '"')).Where(part => part.Length > 0)).ToLowerInvariant();
}
