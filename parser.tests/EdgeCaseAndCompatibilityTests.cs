using System.Text;
using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public sealed class EdgeCaseAndCompatibilityTests
{
    private readonly AnalysisService _service = new();

    [Theory]
    [InlineData(100)]
    [InlineData(110)]
    [InlineData(120)]
    [InlineData(130)]
    [InlineData(140)]
    [InlineData(150)]
    [InlineData(160)]
    [InlineData(170)]
    [InlineData(180)]
    public void AllSupportedCompatibilityLevelsParseSuccessfully(int level)
    {
        const string sql = "CREATE PROCEDURE dbo.CompatCheck AS BEGIN SELECT 1 AS Value; END;";

        var result = _service.Analyze(sql, level);

        Assert.True(result.IsValid);
        Assert.Equal($"TSql{level}Parser", result.ParserVersion);
        Assert.Empty(result.Diagnostics);
        Assert.True(result.IsFlowComplete);
    }

    [Fact]
    public void UnsupportedCompatibilityLevelThrowsArgumentOutOfRangeException()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => _service.Analyze("SELECT 1;", 90));
        Assert.Throws<ArgumentOutOfRangeException>(() => _service.Analyze("SELECT 1;", 190));
    }

    [Fact]
    public void NullOrEmptySqlThrowsExpectedExceptions()
    {
        Assert.Throws<ArgumentNullException>(() => _service.Analyze(null!, 100));
        Assert.Throws<ArgumentException>(() => _service.Analyze(string.Empty, 100));
    }

    [Fact]
    public void PreCancelledTokenThrowsOperationCanceledException()
    {
        using var cts = new CancellationTokenSource();
        cts.Cancel();

        Assert.Throws<OperationCanceledException>(() => _service.Analyze("SELECT 1;", 100, cts.Token));
    }

    [Fact]
    public void DeepNestingTriggersUnresolvedNodeAndMarksFlowIncomplete()
    {
        var sb = new StringBuilder();
        sb.AppendLine("CREATE PROCEDURE dbo.DeepNesting AS");
        sb.AppendLine("BEGIN");
        for (var i = 0; i < 110; i++)
            sb.Append("IF 1 = 1 ");
        sb.AppendLine("SELECT 1;");
        sb.AppendLine("END;");

        var result = _service.Analyze(sb.ToString(), 100);

        Assert.True(result.IsValid);
        Assert.False(result.IsFlowComplete);
        Assert.Contains(result.Nodes, node => node.Kind == "unresolved" && node.Title == "Límite de anidamiento");
        Assert.Contains(result.Notes, note => note.Contains("límite de anidamiento", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void ExcessiveStatementsTruncateNodesAndMarkFlowIncomplete()
    {
        var sb = new StringBuilder();
        sb.AppendLine("CREATE PROCEDURE dbo.LargeFlow AS");
        sb.AppendLine("BEGIN");
        for (var i = 0; i < 420; i++)
            sb.AppendLine($"    SELECT {i};");
        sb.AppendLine("END;");

        var result = _service.Analyze(sb.ToString(), 100);

        Assert.True(result.IsValid);
        Assert.False(result.IsFlowComplete);
        Assert.Equal(400, result.Nodes.Count);
        Assert.True(result.Edges.Count <= 1_200);
        Assert.Contains(result.Notes, note => note.Contains("400 nodos", StringComparison.Ordinal));
    }

    [Fact]
    public void EmptyCatchBlockCreatesSyntheticEmptyCatchHandler()
    {
        const string sql = """
            CREATE PROCEDURE dbo.EmptyCatch AS
            BEGIN
                BEGIN TRY
                    SELECT 1;
                END TRY
                BEGIN CATCH
                END CATCH;
                SELECT 2;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Nodes, node => node.Kind == "exception" && node.Title == "CATCH vacío" && node.IsSynthetic);
        Assert.Contains(result.Edges, edge => edge.Kind == "exception" && edge.Label == "CATCH · excepción");
        Assert.Contains(result.Notes, note => note.Contains("CATCH", StringComparison.Ordinal) && note.Contains("vacío", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void EmptyCatchBlockProducesValidSyntheticFlow()
    {
        const string sql = """
            CREATE PROCEDURE dbo.EmptyCatchSample AS
            BEGIN
                BEGIN TRY
                    SELECT 1;
                END TRY
                BEGIN CATCH
                END CATCH;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Nodes, node => node.Kind == "exception" && node.Title == "CATCH vacío" && node.IsSynthetic);
        Assert.Contains(result.Edges, edge => edge.Kind == "exception");
    }

    [Fact]
    public void RaiserrorExposesBothNormalContinuationAndExceptionPath()
    {
        const string sql = """
            CREATE PROCEDURE dbo.RaiserrorSample AS
            BEGIN
                RAISERROR ('warning or error', 16, 1);
                SELECT 1;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        var raiserrorNode = Assert.Single(result.Nodes, node => node.Title == "RAISERROR" && node.Kind == "exception");
        Assert.Contains(result.Edges, edge => edge.Source == raiserrorNode.Id && edge.Kind == "normal");
        Assert.Contains(result.Edges, edge => edge.Source == raiserrorNode.Id && edge.Kind == "exception" && edge.Label == "RAISERROR");
        Assert.Contains(result.Notes, note => note.Contains("RAISERROR", StringComparison.Ordinal));
    }

    [Fact]
    public void SpExecuteSqlMarksLineageAsPartialWithDynamicSqlNote()
    {
        const string sql = """
            CREATE PROCEDURE dbo.RunDynamicSql AS
            BEGIN
                EXEC dbo.sp_executesql N'SELECT 1';
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.False(result.Lineage.IsComplete);
        Assert.Contains(result.Lineage.Notes, note => note.Contains("SQL dinámico", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void CursorStatementsMarkFlowIncomplete()
    {
        const string sql = """
            CREATE PROCEDURE dbo.CursorSample AS
            BEGIN
                DECLARE cur CURSOR FOR SELECT 1;
                OPEN cur;
                FETCH NEXT FROM cur;
                CLOSE cur;
                DEALLOCATE cur;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.False(result.IsFlowComplete);
        Assert.Contains(result.Notes, note => note.Contains("cursor", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void MergeUpdateDeleteAndSelectIntoProduceAccurateLineage()
    {
        const string sql = """
            CREATE PROCEDURE dbo.DmlLineageAll AS
            BEGIN
                MERGE INTO dbo.DimCustomer AS target
                USING stage.Customer AS src ON target.CustomerId = src.CustomerId
                WHEN MATCHED THEN UPDATE SET target.Name = src.Name
                WHEN NOT MATCHED THEN INSERT (CustomerId, Name) VALUES (src.CustomerId, src.Name);

                UPDATE dbo.OrderSummary
                SET Total = s.Amount
                FROM dbo.OrderSummary AS target
                INNER JOIN stage.OrderDelta AS s ON s.OrderId = target.OrderId;

                DELETE dbo.ArchiveOrders
                FROM dbo.ArchiveOrders AS target
                INNER JOIN stage.ExpiredOrders AS e ON e.OrderId = target.OrderId;

                SELECT CustomerId
                INTO dbo.TempCustomers
                FROM dbo.DimCustomer;
            END;
            """;

        var result = _service.Analyze(sql, 150);

        Assert.True(result.IsValid);
        Assert.Contains(result.Lineage.Edges, e =>
            e.Operation == "MERGE" && e.Source == "data:stage.customer" && e.Target == "data:dbo.dimcustomer");
        Assert.Contains(result.Lineage.Edges, e =>
            e.Operation == "UPDATE" && e.Source == "data:stage.orderdelta" && e.Target == "data:dbo.ordersummary");
        Assert.Contains(result.Lineage.Edges, e =>
            e.Operation == "DELETE" && e.Source == "data:stage.expiredorders" && e.Target == "data:dbo.archiveorders");
        Assert.Contains(result.Lineage.Edges, e =>
            e.Operation == "SELECT INTO" && e.Source == "data:dbo.dimcustomer" && e.Target == "data:dbo.tempcustomers");
    }

    [Fact]
    public void SyntaxErrorReturnsDiagnosticsAndMarksFlowAndLineageIncomplete()
    {
        const string sql = "CREATE PROCEDURE dbo.Broken AS BEGIN SELECT FROM WHERE; END;";

        var result = _service.Analyze(sql, 150);

        Assert.False(result.IsValid);
        Assert.NotEmpty(result.Diagnostics);
        Assert.False(result.IsFlowComplete);
        Assert.False(result.Lineage.IsComplete);
        Assert.Contains(result.Notes, note => note.Contains("errores de sintaxis", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(result.Lineage.Notes, note => note.Contains("errores de sintaxis", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void MultiBatchScriptAddsMultiBatchNote()
    {
        const string sql = """
            SELECT 1;
            GO
            SELECT 2;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Notes, note => note.Contains("varios lotes", StringComparison.OrdinalIgnoreCase));
    }
}
