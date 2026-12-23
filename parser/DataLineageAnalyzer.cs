using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

/// <summary>
/// Builds a conservative, syntax-based data-lineage view. It does not execute SQL
/// and never claims that a syntactic source-to-target relationship was exercised.
/// </summary>
public static class DataLineageAnalyzer
{
    private static readonly char[] QuoteTrimChars = ['[', ']', '"'];

    public static DataLineage Analyze(TSqlFragment root) =>
        Analyze(root, CancellationToken.None);

    public static DataLineage Analyze(TSqlFragment root, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(root);
        cancellationToken.ThrowIfCancellationRequested();

        var nodes = new Dictionary<string, LineageNode>(StringComparer.OrdinalIgnoreCase);
        var edges = new Dictionary<string, LineageEdge>(StringComparer.OrdinalIgnoreCase);
        var notes = new List<string>();
        var isComplete = true;

        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var targetScopes = new List<TargetScope>(4);
        var stack = new Stack<TraversalFrame>();
        var childrenBuffer = new List<TSqlFragment>(8);
        stack.Push(new TraversalFrame(root, AstReflectionHelper.EmptyCteSet, IsTargetScopePop: false));
        var steps = 0;

        while (stack.Count > 0)
        {
            if ((++steps & 63) == 0)
                cancellationToken.ThrowIfCancellationRequested();

            var frame = stack.Pop();
            if (frame.IsTargetScopePop)
            {
                targetScopes.RemoveAt(targetScopes.Count - 1);
                continue;
            }

            var current = frame.Fragment!;
            if (!visited.Add(current))
                continue;

            var currentCtes = current is TSqlStatement statement
                ? AstReflectionHelper.ExtractStatementCteNames(statement)
                : frame.CteNames;

            var pushedTargetScope = false;

            switch (current)
            {
                case InsertStatement insertStatement:
                    pushedTargetScope = EnterDmlScope(
                        insertStatement,
                        "INSERT",
                        insertStatement.InsertSpecification?.Target,
                        isInsertExec: insertStatement.InsertSpecification?.InsertSource is ExecuteInsertSource,
                        nodes,
                        notes,
                        targetScopes,
                        ref isComplete);
                    break;

                case UpdateStatement updateStatement:
                    pushedTargetScope = EnterDmlScope(
                        updateStatement,
                        "UPDATE",
                        updateStatement.UpdateSpecification?.Target,
                        isInsertExec: false,
                        nodes,
                        notes,
                        targetScopes,
                        ref isComplete);
                    break;

                case DeleteStatement deleteStatement:
                    pushedTargetScope = EnterDmlScope(
                        deleteStatement,
                        "DELETE",
                        deleteStatement.DeleteSpecification?.Target,
                        isInsertExec: false,
                        nodes,
                        notes,
                        targetScopes,
                        ref isComplete);
                    break;

                case MergeStatement mergeStatement:
                    pushedTargetScope = EnterDmlScope(
                        mergeStatement,
                        "MERGE",
                        mergeStatement.MergeSpecification?.Target,
                        isInsertExec: false,
                        nodes,
                        notes,
                        targetScopes,
                        ref isComplete);
                    break;

                case CreateViewStatement or CreateOrAlterViewStatement:
                    var viewStatement = (ViewStatementBody)current;
                    var viewTargetName = AstReflectionHelper.ReadSchemaObjectName(viewStatement.SchemaObjectName);
                    pushedTargetScope = EnterCreateTargetScope(
                        current,
                        viewTargetName,
                        "VIEW",
                        nodes,
                        notes,
                        targetScopes,
                        ref isComplete);
                    break;

                case SelectStatement { Into: { } selectInto }:
                    var selectIntoTarget = AstReflectionHelper.ReadSchemaObjectName(selectInto);
                    if (!string.IsNullOrWhiteSpace(selectIntoTarget))
                    {
                        pushedTargetScope = EnterCreateTargetScope(
                            current,
                            selectIntoTarget,
                            "SELECT INTO",
                            nodes,
                            notes,
                            targetScopes,
                            ref isComplete);
                    }
                    break;

                case QuerySpecification:
                    if (AstReflectionHelper.GetPropertyFragment(current, "Into") is MultiPartIdentifier queryInto)
                    {
                        var queryIntoTarget = AstReflectionHelper.ReadSchemaObjectName(queryInto);
                        if (!string.IsNullOrWhiteSpace(queryIntoTarget))
                        {
                            pushedTargetScope = EnterCreateTargetScope(
                                current,
                                queryIntoTarget,
                                "SELECT INTO",
                                nodes,
                                notes,
                                targetScopes,
                                ref isComplete);
                        }
                    }
                    break;

                case NamedTableReference namedTable:
                    var tableName = AstReflectionHelper.ReadSchemaObjectName(namedTable.SchemaObject);
                    if (!string.IsNullOrWhiteSpace(tableName) && !IsCommonTableExpressionReference(tableName, currentCtes))
                    {
                        AddNode(nodes, tableName, "source", namedTable.StartLine);
                        ConnectToActiveTargets(edges, namedTable, tableName, targetScopes);
                    }
                    break;

                case SchemaObjectFunctionTableReference funcTable:
                    var funcName = AstReflectionHelper.ReadSchemaObjectName(funcTable.SchemaObject);
                    if (!string.IsNullOrWhiteSpace(funcName))
                    {
                        AddNode(nodes, funcName, "function", funcTable.StartLine);
                        ConnectToActiveTargets(edges, funcTable, funcName, targetScopes);
                    }
                    break;

                case ExecuteStatement executeStatement:
                    HandleExecuteStatement(executeStatement, targetScopes, notes, ref isComplete);
                    break;
            }

            if (pushedTargetScope)
                stack.Push(new TraversalFrame(null, currentCtes, IsTargetScopePop: true));

            childrenBuffer.Clear();
            AstReflectionHelper.AppendChildren(current, childrenBuffer);
            for (var i = childrenBuffer.Count - 1; i >= 0; i--)
                stack.Push(new TraversalFrame(childrenBuffer[i], currentCtes, IsTargetScopePop: false));
        }

        if (edges.Count == 0)
            notes.Add("No se identificaron relaciones estáticas origen-destino. Las referencias de lectura se conservan como nodos, pero un SELECT sin destino no implica una escritura.");

        var orderedNodes = nodes.Values.ToList();
        orderedNodes.Sort(static (left, right) => StringComparer.OrdinalIgnoreCase.Compare(left.Name, right.Name));

        var orderedEdges = edges.Values.ToList();
        orderedEdges.Sort(static (left, right) =>
        {
            var lineCompare = left.Line.CompareTo(right.Line);
            return lineCompare != 0
                ? lineCompare
                : StringComparer.Ordinal.Compare(left.Id, right.Id);
        });

        return new DataLineage(
            orderedNodes,
            orderedEdges,
            notes.Distinct(StringComparer.Ordinal).ToArray(),
            isComplete);
    }

    private static bool EnterDmlScope(
        TSqlStatement statement,
        string operation,
        TSqlFragment? target,
        bool isInsertExec,
        Dictionary<string, LineageNode> nodes,
        List<string> notes,
        List<TargetScope> targetScopes,
        ref bool isComplete)
    {
        var line = Math.Max(1, statement.StartLine);
        if (target is null)
        {
            isComplete = false;
            notes.Add($"No se pudo identificar el destino de una instrucción {operation} en la línea {line}.");
            return false;
        }

        var targetName = ReadTargetObjectName(target);
        if (string.IsNullOrWhiteSpace(targetName))
        {
            isComplete = false;
            notes.Add($"El destino de {operation} en la línea {line} no tiene un nombre estático resoluble.");
            return false;
        }

        AddNode(nodes, targetName, "target", target.StartLine);
        if (isInsertExec)
        {
            isComplete = false;
            notes.Add($"INSERT EXEC en la línea {line} ejecuta un procedimiento cuyo origen de datos no se infiere en esta versión.");
        }

        targetScopes.Add(new TargetScope(targetName, operation, line, target, IsInsert: operation == "INSERT"));
        return true;
    }

    private static bool EnterCreateTargetScope(
        TSqlFragment statement,
        string? targetName,
        string operation,
        Dictionary<string, LineageNode> nodes,
        List<string> notes,
        List<TargetScope> targetScopes,
        ref bool isComplete)
    {
        var line = Math.Max(1, statement.StartLine);
        if (string.IsNullOrWhiteSpace(targetName))
        {
            isComplete = false;
            notes.Add($"No se pudo identificar el objeto destino de {operation} en la línea {line}.");
            return false;
        }

        AddNode(nodes, targetName, "target", statement.StartLine);
        targetScopes.Add(new TargetScope(targetName, operation, line, ExcludedTargetFragment: null, IsInsert: false));
        return true;
    }

    private static void ConnectToActiveTargets(
        Dictionary<string, LineageEdge> edges,
        TSqlFragment sourceFragment,
        string sourceName,
        List<TargetScope> targetScopes)
    {
        for (var i = 0; i < targetScopes.Count; i++)
        {
            var scope = targetScopes[i];
            if (!ReferenceEquals(sourceFragment, scope.ExcludedTargetFragment))
                AddEdge(edges, sourceName, scope.TargetName, scope.Operation, scope.Line);
        }
    }

    private static void HandleExecuteStatement(
        ExecuteStatement executeStatement,
        List<TargetScope> targetScopes,
        List<string> notes,
        ref bool isComplete)
    {
        for (var i = 0; i < targetScopes.Count; i++)
        {
            if (targetScopes[i].IsInsert)
            {
                isComplete = false;
                notes.Add($"INSERT EXEC en la línea {targetScopes[i].Line} ejecuta un procedimiento cuyo origen de datos no se infiere en esta versión.");
            }
        }

        var executeObject = AstReflectionHelper.ReadExecuteSchemaObject(executeStatement);
        var executeName = AstReflectionHelper.ReadSchemaObjectName(executeObject);
        var executorName = ExtractLastSegment(executeName);
        var isDynamicExecutor = executorName is null ||
            executorName.Equals("sp_executesql", StringComparison.OrdinalIgnoreCase) ||
            executorName.Equals("sp_prepexec", StringComparison.OrdinalIgnoreCase) ||
            executorName.Equals("sp_prepare", StringComparison.OrdinalIgnoreCase) ||
            executorName.Equals("sp_execute", StringComparison.OrdinalIgnoreCase);

        var line = Math.Max(1, executeStatement.StartLine);
        isComplete = false;
        if (isDynamicExecutor)
            notes.Add($"Se detectó EXEC sin contenido estático resoluble en la línea {line}; el SQL dinámico puede ocultar linaje.");
        else
            notes.Add($"La llamada estática a {executeName} en la línea {line} no incorpora todavía el linaje interno del procedimiento llamado.");
    }

    private static string? ReadTargetObjectName(TSqlFragment target) => target switch
    {
        NamedTableReference namedTable => AstReflectionHelper.ReadSchemaObjectName(namedTable.SchemaObject),
        SchemaObjectFunctionTableReference funcTable => AstReflectionHelper.ReadSchemaObjectName(funcTable.SchemaObject),
        MultiPartIdentifier multiPart => AstReflectionHelper.ReadSchemaObjectName(multiPart),
        _ => AstReflectionHelper.ReadSchemaObjectName(AstReflectionHelper.FindFirstDescendant<SchemaObjectName>(target))
    };

    private static string? ExtractLastSegment(string? qualifiedName)
    {
        if (string.IsNullOrEmpty(qualifiedName))
            return null;

        var lastDot = qualifiedName.LastIndexOf('.');
        return lastDot < 0 ? qualifiedName : qualifiedName[(lastDot + 1)..];
    }

    private static bool IsCommonTableExpressionReference(string name, HashSet<string> commonTableExpressions) =>
        commonTableExpressions.Count > 0 &&
        !name.Contains('.', StringComparison.Ordinal) &&
        commonTableExpressions.Contains(name);

    private static void AddNode(Dictionary<string, LineageNode> nodes, string name, string kind, int line)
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

    private static void AddEdge(Dictionary<string, LineageEdge> edges, string sourceName, string targetName, string operation, int line)
    {
        var source = $"data:{Normalize(sourceName)}";
        var target = $"data:{Normalize(targetName)}";
        if (string.Equals(source, target, StringComparison.OrdinalIgnoreCase))
            return;

        var id = $"{operation}:{source}->{target}:{line}";
        edges.TryAdd(id, new LineageEdge(id, source, target, operation, line));
    }

    // Lineage ids are machine keys: canonical lowercase so the same object referenced
    // with different casings yields one node (SQL Server object names are case-insensitive).
    // Display names keep the original casing.
    private static string Normalize(string name)
    {
        var segments = name.Split('.');
        var cleaned = new List<string>(segments.Length);
        for (var i = 0; i < segments.Length; i++)
        {
            var part = segments[i].Trim().Trim(QuoteTrimChars);
            if (part.Length > 0)
                cleaned.Add(part);
        }

        return string.Join('.', cleaned).ToLowerInvariant();
    }

    private readonly record struct TraversalFrame(
        TSqlFragment? Fragment,
        HashSet<string> CteNames,
        bool IsTargetScopePop);

    private readonly record struct TargetScope(
        string TargetName,
        string Operation,
        int Line,
        TSqlFragment? ExcludedTargetFragment,
        bool IsInsert);
}
