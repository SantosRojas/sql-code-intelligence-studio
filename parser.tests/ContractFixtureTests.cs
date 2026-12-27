using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using SqlAnalyzer;
using Xunit;
using Xunit.Abstractions;

namespace SqlAnalyzerTests;

public sealed class ContractFixtureTests(ITestOutputHelper output)
{
    private static readonly JsonSerializerOptions WebJsonOptions = new(JsonSerializerDefaults.Web);
    private readonly AnalysisService _service = new();

    [Theory]
    [InlineData("sample-procedure.sql", 150)]
    [InlineData("v02-control-flow.sql", 100)]
    [InlineData("v03-dependencies-lineage.sql", 100)]
    public void FixturesSerializeToExactRustCamelCaseJsonContract(string fixtureName, int compatibilityLevel)
    {
        var sql = ReadFixture(fixtureName);
        var response = _service.Analyze(sql, compatibilityLevel);

        Assert.True(response.IsValid);
        Assert.Empty(response.Diagnostics);
        Assert.NotEmpty(response.Nodes);
        Assert.NotEmpty(response.Edges);

        var json = JsonSerializer.Serialize(response, WebJsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.True(root.TryGetProperty("isValid", out var isValid) && isValid.GetBoolean());
        Assert.Equal($"TSql{compatibilityLevel}Parser", root.GetProperty("parserVersion").GetString());
        Assert.Equal(JsonValueKind.Array, root.GetProperty("diagnostics").ValueKind);
        Assert.Equal(JsonValueKind.Array, root.GetProperty("nodes").ValueKind);
        Assert.Equal(JsonValueKind.Array, root.GetProperty("edges").ValueKind);
        Assert.Equal(JsonValueKind.Array, root.GetProperty("dependencies").ValueKind);
        Assert.Equal(JsonValueKind.Array, root.GetProperty("notes").ValueKind);
        Assert.Equal(JsonValueKind.True, root.GetProperty("isFlowComplete").ValueKind);
        Assert.Equal(JsonValueKind.Array, root.GetProperty("qualityFindings").ValueKind);

        if (root.GetProperty("qualityFindings").GetArrayLength() > 0)
        {
            var firstFinding = root.GetProperty("qualityFindings")[0];
            Assert.True(firstFinding.TryGetProperty("code", out _));
            Assert.True(firstFinding.TryGetProperty("severity", out _));
            Assert.True(firstFinding.TryGetProperty("category", out _));
            Assert.True(firstFinding.TryGetProperty("message", out _));
            Assert.True(firstFinding.TryGetProperty("line", out _));
            Assert.True(firstFinding.TryGetProperty("column", out _));
        }

        var firstNode = root.GetProperty("nodes")[0];
        Assert.True(firstNode.TryGetProperty("id", out _));
        Assert.True(firstNode.TryGetProperty("kind", out _));
        Assert.True(firstNode.TryGetProperty("title", out _));
        Assert.True(firstNode.TryGetProperty("lineStart", out _));
        Assert.True(firstNode.TryGetProperty("lineEnd", out _));
        Assert.True(firstNode.TryGetProperty("snippet", out _));
        Assert.True(firstNode.TryGetProperty("isSynthetic", out _));

        var firstEdge = root.GetProperty("edges")[0];
        Assert.True(firstEdge.TryGetProperty("id", out _));
        Assert.True(firstEdge.TryGetProperty("source", out _));
        Assert.True(firstEdge.TryGetProperty("target", out _));
        Assert.True(firstEdge.TryGetProperty("label", out _));
        Assert.True(firstEdge.TryGetProperty("kind", out _));

        var firstDep = root.GetProperty("dependencies")[0];
        Assert.True(firstDep.TryGetProperty("name", out _));
        Assert.True(firstDep.TryGetProperty("kind", out _));
        Assert.True(firstDep.TryGetProperty("line", out _));
        Assert.True(firstDep.TryGetProperty("schemaName", out _));
        Assert.True(firstDep.TryGetProperty("objectName", out _));
        Assert.True(firstDep.TryGetProperty("databaseName", out _));
        Assert.True(firstDep.TryGetProperty("serverName", out _));

        var lineage = root.GetProperty("lineage");
        Assert.Equal(JsonValueKind.Array, lineage.GetProperty("nodes").ValueKind);
        Assert.Equal(JsonValueKind.Array, lineage.GetProperty("edges").ValueKind);
        Assert.Equal(JsonValueKind.Array, lineage.GetProperty("notes").ValueKind);
        Assert.True(lineage.TryGetProperty("isComplete", out _));
    }

    [Fact]
    public void V03DependenciesAndLineageFixtureExtractsExpectedSemantics()
    {
        var sql = ReadFixture("v03-dependencies-lineage.sql");
        var response = _service.Analyze(sql, 100);

        Assert.True(response.IsValid);
        Assert.Contains(response.Dependencies, d => d.Name == "stage.Sales" && d.Kind == "table-or-view");
        Assert.Contains(response.Dependencies, d => d.Name == "mart.SalesSummary" && d.Kind == "table-or-view");
        Assert.Contains(response.Dependencies, d => d.Name == "dbo.ufn_CalculateNetAmount" && d.Kind == "function");
        Assert.Contains(response.Dependencies, d => d.Name == "audit.usp_RegisterBatch" && d.Kind == "procedure");
        Assert.Contains(response.Dependencies, d => d.Name == "audit.BatchLog" && d.Kind == "table-or-view");
        Assert.DoesNotContain(response.Dependencies, d => d.Name == "SourceRows");

        Assert.Contains(response.Lineage.Edges, e =>
            e.Operation == "INSERT" &&
            e.Source == "data:stage.sales" &&
            e.Target == "data:mart.salessummary" &&
            e.Confidence == "ast");
        Assert.DoesNotContain(response.Lineage.Nodes, n => n.Name == "SourceRows");
    }

    [Fact]
    public void V02ControlFlowFixtureExtractsExpectedBranchesLoopAndTryCatch()
    {
        var sql = ReadFixture("v02-control-flow.sql");
        var response = _service.Analyze(sql, 100);

        Assert.True(response.IsValid);
        Assert.True(response.IsFlowComplete);
        Assert.Contains(response.Nodes, n => n.Kind == "decision" && n.Title == "Condición IF");
        Assert.Contains(response.Nodes, n => n.Kind == "loop" && n.Title == "Condición WHILE");
        Assert.Contains(response.Nodes, n => n.Kind == "exception" && n.Title == "Bloque TRY / CATCH");
        Assert.Contains(response.Edges, e => e.Label == "CONTINUE" && e.Kind == "loop");
        Assert.Contains(response.Edges, e => e.Label == "BREAK" && e.Kind == "branch");
    }

    [Fact]
    public void BenchmarkFixturesOver200IterationsReportsP50AndP95()
    {
        MeasureFixture("v02-control-flow.sql", 100);
        MeasureFixture("v03-dependencies-lineage.sql", 100);
    }

    private void MeasureFixture(string fixtureName, int compatibilityLevel)
    {
        const int warmupIterations = 20;
        const int measuredIterations = 200;
        var sql = ReadFixture(fixtureName);

        for (var i = 0; i < warmupIterations; i++)
            _ = _service.Analyze(sql, compatibilityLevel);

        var samplesMs = new double[measuredIterations];
        for (var i = 0; i < measuredIterations; i++)
        {
            var start = Stopwatch.GetTimestamp();
            var result = _service.Analyze(sql, compatibilityLevel);
            samplesMs[i] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            Assert.True(result.IsValid);
        }

        Array.Sort(samplesMs);
        var p50 = samplesMs[(int)(measuredIterations * 0.50)];
        var p95 = samplesMs[(int)(measuredIterations * 0.95) - 1];
        output.WriteLine(
            string.Create(
                CultureInfo.InvariantCulture,
                $"BENCHMARK {fixtureName} ({measuredIterations} iters): p50={p50:F3}ms, p95={p95:F3}ms"));
    }

    private static string ReadFixture(string fileName)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            var candidate = Path.Combine(directory.FullName, "tests", fileName);
            if (File.Exists(candidate))
                return File.ReadAllText(candidate);
            directory = directory.Parent;
        }

        throw new FileNotFoundException($"Could not locate fixture tests/{fileName} from {AppContext.BaseDirectory}.");
    }
}
