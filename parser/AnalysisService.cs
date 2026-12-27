using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

public sealed partial class AnalysisService
{
    public static readonly int[] SupportedCompatibilityLevels = [100, 110, 120, 130, 140, 150, 160, 170, 180];
    private const int MaxDiagramNodes = 400;
    private const int MaxDiagramEdges = 1_200;
    private const int MaxSnippetLength = 520;

    private static readonly string[] BaseNotes =
    [
        "El diagrama representa el flujo de control estático reconocido en el AST: las ramas IF/ELSE se separan, los ciclos WHILE regresan a su condición y las rutas TRY/CATCH convergen cuando terminan normalmente.",
        "El análisis no ejecuta SQL. Conserva una salida de excepción posible para cada sentencia ejecutable y la conecta con CATCH o con una salida no controlada; esto expresa posibilidad, no certeza de error.",
        "No puede determinar valores de variables, resultados de consultas ni qué instrucciones producirán una excepción en tiempo de ejecución.",
        "Las instrucciones SQL dinámicas, nombres construidos en tiempo de ejecución, GOTO y algunas transferencias de control especiales pueden limitar la precisión del grafo. Revisa los nodos y notas marcados como aproximados."
    ];

    public AnalyzeResponse Analyze(string sql, int compatibilityLevel) =>
        Analyze(sql, compatibilityLevel, CancellationToken.None);

    public AnalyzeResponse Analyze(string sql, int compatibilityLevel, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(sql);
        if (sql.Length == 0)
            throw new ArgumentException("El código SQL está vacío.", nameof(sql));

        cancellationToken.ThrowIfCancellationRequested();

        var parser = CreateParser(compatibilityLevel);
        TSqlFragment fragment;
        IList<ParseError> parseErrors;
        using (var reader = new StringReader(sql))
        {
            fragment = parser.Parse(reader, out parseErrors);
        }

        cancellationToken.ThrowIfCancellationRequested();

        ParseDiagnostic[] diagnostics = parseErrors.Count == 0
            ? []
            : parseErrors
                .Select(static error => new ParseDiagnostic(error.Message, error.Line, error.Column, error.Number))
                .ToArray();

        var graph = new ControlFlowGraphBuilder(sql, cancellationToken);
        graph.Build(fragment);

        cancellationToken.ThrowIfCancellationRequested();

        var dependencies = CollectDependencies(fragment, cancellationToken);
        dependencies.Sort(static (left, right) =>
        {
            var lineCompare = left.Line.CompareTo(right.Line);
            return lineCompare != 0
                ? lineCompare
                : StringComparer.OrdinalIgnoreCase.Compare(left.Name, right.Name);
        });

        var qualityFindings = QualityAnalyzer.Analyze(fragment, cancellationToken);
        cancellationToken.ThrowIfCancellationRequested();

        var lineage = DataLineageAnalyzer.Analyze(fragment, cancellationToken);
        if (parseErrors.Count > 0)
        {
            var lineageNotes = new string[lineage.Notes.Count + 1];
            for (var i = 0; i < lineage.Notes.Count; i++)
                lineageNotes[i] = lineage.Notes[i];
            lineageNotes[^1] = "El parser encontró errores de sintaxis; el linaje generado es parcial.";
            lineage = lineage with
            {
                Notes = lineageNotes,
                IsComplete = false
            };
        }

        var notes = new List<string>(BaseNotes.Length + graph.Notes.Count + 1);
        notes.AddRange(BaseNotes);
        notes.AddRange(graph.Notes);
        if (parseErrors.Count > 0)
            notes.Add("El parser encontró errores de sintaxis; el flujo generado es parcial y no debe considerarse completo.");

        return new AnalyzeResponse(
            parseErrors.Count == 0,
            $"TSql{compatibilityLevel}Parser",
            diagnostics,
            graph.Nodes,
            graph.Edges,
            dependencies,
            notes.Distinct(StringComparer.Ordinal).ToArray(),
            parseErrors.Count == 0 && !graph.WasTruncated && !graph.HasUnresolvedControlFlow,
            lineage,
            qualityFindings);
    }

    private static TSqlParser CreateParser(int level) => level switch
    {
        100 => new TSql100Parser(initialQuotedIdentifiers: true),
        110 => new TSql110Parser(initialQuotedIdentifiers: true),
        120 => new TSql120Parser(initialQuotedIdentifiers: true),
        130 => new TSql130Parser(initialQuotedIdentifiers: true),
        140 => new TSql140Parser(initialQuotedIdentifiers: true),
        150 => new TSql150Parser(initialQuotedIdentifiers: true),
        160 => new TSql160Parser(initialQuotedIdentifiers: true),
        170 => new TSql170Parser(initialQuotedIdentifiers: true),
        180 => new TSql180Parser(initialQuotedIdentifiers: true),
        _ => throw new ArgumentOutOfRangeException(nameof(level), "Nivel T-SQL no soportado.")
    };
}
