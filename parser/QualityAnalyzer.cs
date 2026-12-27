using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

/// <summary>
/// Static, best-effort T-SQL quality rules over the ScriptDom AST.
/// Findings are advisory and never block analysis.
/// </summary>
internal static class QualityAnalyzer
{
    internal const int MaxFindings = 100;

    internal static IReadOnlyList<QualityFinding> Analyze(TSqlFragment root, CancellationToken cancellationToken)
    {
        var findings = new List<QualityFinding>();
        var dedupe = new HashSet<string>(StringComparer.Ordinal);
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<TSqlFragment>();
        var children = new List<TSqlFragment>(8);
        stack.Push(root);
        var steps = 0;

        while (stack.Count > 0)
        {
            if ((++steps & 63) == 0)
                cancellationToken.ThrowIfCancellationRequested();

            var current = stack.Pop();
            if (!visited.Add(current))
                continue;

            switch (current)
            {
                case SelectStarExpression:
                    Add(
                        findings,
                        dedupe,
                        "SQL001",
                        "warning",
                        "estilo",
                        "Evita SELECT *; enumera solo las columnas necesarias.",
                        current);
                    break;

                case TableHint hint when hint.HintKind is TableHintKind.NoLock or TableHintKind.ReadUncommitted:
                    Add(
                        findings,
                        dedupe,
                        "SQL002",
                        "warning",
                        "concurrencia",
                        "Evita NOLOCK/READUNCOMMITTED; usa READ COMMITTED SNAPSHOT o un nivel de aislamiento explícito.",
                        current);
                    break;

                case UpdateStatement update when update.UpdateSpecification?.WhereClause is null:
                    Add(
                        findings,
                        dedupe,
                        "SQL003",
                        "warning",
                        "integridad",
                        "UPDATE sin cláusula WHERE afecta todas las filas de la tabla.",
                        current);
                    break;

                case DeleteStatement delete when delete.DeleteSpecification?.WhereClause is null:
                    Add(
                        findings,
                        dedupe,
                        "SQL003",
                        "warning",
                        "integridad",
                        "DELETE sin cláusula WHERE elimina todas las filas de la tabla.",
                        current);
                    break;

                case DeclareCursorStatement:
                    Add(
                        findings,
                        dedupe,
                        "SQL004",
                        "info",
                        "rendimiento",
                        "Se declaró un cursor; evalúa una solución basada en conjuntos.",
                        current);
                    break;

                case RaiseErrorStatement:
                    Add(
                        findings,
                        dedupe,
                        "SQL005",
                        "info",
                        "modernizacion",
                        "Considera THROW en lugar de RAISERROR para propagar errores.",
                        current);
                    break;
            }

            children.Clear();
            AstReflectionHelper.AppendChildren(current, children);
            for (var i = children.Count - 1; i >= 0; i--)
                stack.Push(children[i]);
        }

        findings.Sort(static (left, right) =>
        {
            var line = left.Line.CompareTo(right.Line);
            if (line != 0)
                return line;
            var column = left.Column.CompareTo(right.Column);
            return column != 0 ? column : StringComparer.Ordinal.Compare(left.Code, right.Code);
        });

        return findings.Count > MaxFindings ? findings.GetRange(0, MaxFindings) : findings;
    }

    private static void Add(
        List<QualityFinding> findings,
        HashSet<string> dedupe,
        string code,
        string severity,
        string category,
        string message,
        TSqlFragment fragment)
    {
        var line = Math.Max(1, fragment.StartLine);
        var column = Math.Max(1, fragment.StartColumn);
        if (!dedupe.Add($"{code}:{line}:{column}"))
            return;
        findings.Add(new QualityFinding(code, severity, category, message, line, column));
    }
}
