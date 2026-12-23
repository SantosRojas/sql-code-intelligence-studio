using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

public sealed partial class AnalysisService
{
    private static List<Dependency> CollectDependencies(TSqlFragment root, CancellationToken cancellationToken)
    {
        var result = new Dictionary<string, Dependency>(StringComparer.OrdinalIgnoreCase);
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<(TSqlFragment Fragment, HashSet<string> CteNames)>();
        var childrenBuffer = new List<TSqlFragment>(8);
        stack.Push((root, AstReflectionHelper.EmptyCteSet));
        var steps = 0;

        while (stack.Count > 0)
        {
            if ((++steps & 63) == 0)
                cancellationToken.ThrowIfCancellationRequested();

            var (current, inheritedCtes) = stack.Pop();
            if (!visited.Add(current))
                continue;

            var scopedCtes = current is TSqlStatement statement
                ? AstReflectionHelper.ExtractStatementCteNames(statement)
                : inheritedCtes;

            switch (current)
            {
                case NamedTableReference namedTable:
                    AddSchemaObjectDependency(result, namedTable.SchemaObject, "table-or-view", namedTable.StartLine, scopedCtes, checkCte: true);
                    break;

                case SchemaObjectFunctionTableReference funcTable:
                    AddSchemaObjectDependency(result, funcTable.SchemaObject, "function", funcTable.StartLine, scopedCtes, checkCte: false);
                    break;

                case ExecuteStatement executeStatement:
                    var executeSchemaObject = AstReflectionHelper.ReadExecuteSchemaObject(executeStatement);
                    AddSchemaObjectDependency(result, executeSchemaObject, "procedure", executeStatement.StartLine, scopedCtes, checkCte: false);
                    break;

                case FunctionCall
                {
                    CallTarget: MultiPartIdentifierCallTarget { MultiPartIdentifier: { } multipart },
                    FunctionName.Value: { } functionValue
                } when !string.IsNullOrWhiteSpace(functionValue):
                    // A schema-qualified scalar UDF is represented by FunctionCall +
                    // MultiPartIdentifierCallTarget, not by SchemaObjectFunctionTableReference.
                    var ownerParts = AstReflectionHelper.ReadSchemaObjectParts(multipart);
                    if (ownerParts.Count > 0)
                    {
                        ownerParts.Add(functionValue);
                        AddStructuredDependency(result, string.Join('.', ownerParts), "function", current.StartLine, ownerParts);
                    }
                    break;
            }

            childrenBuffer.Clear();
            AstReflectionHelper.AppendChildren(current, childrenBuffer);
            for (var i = childrenBuffer.Count - 1; i >= 0; i--)
                stack.Push((childrenBuffer[i], scopedCtes));
        }

        return [.. result.Values];
    }

    private static void AddSchemaObjectDependency(
        Dictionary<string, Dependency> result,
        SchemaObjectName? schemaObject,
        string kind,
        int line,
        HashSet<string> scopedCtes,
        bool checkCte)
    {
        if (schemaObject is null)
            return;

        var parts = AstReflectionHelper.ReadSchemaObjectParts(schemaObject);
        if (parts.Count == 0)
            return;

        if (checkCte && parts.Count == 1 && scopedCtes.Contains(parts[0]))
            return;

        AddStructuredDependency(result, string.Join('.', parts), kind, line, parts);
    }

    private static void AddStructuredDependency(
        Dictionary<string, Dependency> result,
        string name,
        string kind,
        int line,
        List<string> parts)
    {
        if (string.IsNullOrWhiteSpace(name) || parts.Count == 0)
            return;

        var objectName = parts[^1];
        var schemaName = parts.Count >= 2 ? parts[^2] : null;
        var databaseName = parts.Count >= 3 ? parts[^3] : null;
        var serverName = parts.Count >= 4 ? parts[^4] : null;
        result.TryAdd(
            $"{kind}:{name}",
            new Dependency(
                name,
                kind,
                Math.Max(1, line),
                schemaName,
                objectName,
                databaseName,
                serverName));
    }
}
