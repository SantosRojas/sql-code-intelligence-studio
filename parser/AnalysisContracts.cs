namespace SqlAnalyzer;

public sealed record AnalyzeRequest(string Sql, int CompatibilityLevel = 100);

public sealed record ParseDiagnostic(string Message, int Line, int Column, int Number);

public sealed record FlowNode(
    string Id,
    string Kind,
    string Title,
    int LineStart,
    int LineEnd,
    string Snippet,
    bool IsSynthetic = false);

public sealed record FlowEdge(
    string Id,
    string Source,
    string Target,
    string? Label = null,
    string Kind = "normal");

public sealed record Dependency(
    string Name,
    string Kind,
    int Line,
    string? SchemaName = null,
    string? ObjectName = null,
    string? DatabaseName = null,
    string? ServerName = null);

public sealed record LineageNode(string Id, string Name, string Kind, int Line);

public sealed record LineageEdge(
    string Id,
    string Source,
    string Target,
    string Operation,
    int Line,
    string Confidence = "ast");

public sealed record DataLineage(
    IReadOnlyList<LineageNode> Nodes,
    IReadOnlyList<LineageEdge> Edges,
    IReadOnlyList<string> Notes,
    bool IsComplete);

public sealed record QualityFinding(
    string Code,
    string Severity,
    string Category,
    string Message,
    int Line,
    int Column);

public sealed record AnalyzeResponse(
    bool IsValid,
    string ParserVersion,
    IReadOnlyList<ParseDiagnostic> Diagnostics,
    IReadOnlyList<FlowNode> Nodes,
    IReadOnlyList<FlowEdge> Edges,
    IReadOnlyList<Dependency> Dependencies,
    IReadOnlyList<string> Notes,
    bool IsFlowComplete,
    DataLineage Lineage,
    IReadOnlyList<QualityFinding> QualityFindings);
