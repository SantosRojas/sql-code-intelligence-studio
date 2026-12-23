using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public sealed class DataLineageTests
{
    private readonly AnalysisService _service = new();

    [Fact]
    public void InsertSelectCreatesSourceToDestinationLineage()
    {
        const string sql = """
            CREATE PROCEDURE dbo.LoadFact AS
            BEGIN
                INSERT INTO dbo.FactSales (SaleId, Amount)
                SELECT SaleId, Amount
                FROM dbo.StageSales;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Lineage.Nodes, node => node.Name == "dbo.FactSales" && node.Kind == "target");
        Assert.Contains(result.Lineage.Nodes, node => node.Name == "dbo.StageSales");
        Assert.Contains(result.Lineage.Edges, edge =>
            edge.Operation == "INSERT" &&
            edge.Source == "data:dbo.stagesales" &&
            edge.Target == "data:dbo.factsales");
    }

    [Fact]
    public void DmlTargetKeepsTargetRoleWhenAlsoSeenAsTableReference()
    {
        const string sql = "CREATE PROCEDURE dbo.UpdateFact AS UPDATE dbo.FactSales SET Amount = source.Amount FROM dbo.FactSales AS target INNER JOIN dbo.StageSales AS source ON source.SaleId = target.SaleId;";

        var result = _service.Analyze(sql, 100);

        Assert.Contains(result.Lineage.Nodes, node => node.Name == "dbo.FactSales" && node.Kind == "target");
    }

    [Fact]
    public void StaticProcedureCallMarksComposedLineageAsPartial()
    {
        const string sql = "CREATE PROCEDURE dbo.Root AS EXEC dbo.UpdateInventory;";

        var result = _service.Analyze(sql, 100);

        Assert.False(result.Lineage.IsComplete);
        Assert.Contains(result.Lineage.Notes, note => note.Contains("linaje interno", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void CreateViewProducesLineageFromSourceToView()
    {
        const string sql = """
            CREATE VIEW dbo.vSales AS
            SELECT SaleId, Amount
            FROM dbo.FactSales;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Lineage.Edges, edge => edge.Operation == "VIEW" && edge.Target == "data:dbo.vsales");
        Assert.Contains(result.Lineage.Edges, edge => edge.Source == "data:dbo.factsales");
    }

    [Fact]
    public void StaticProcedureDependencyContainsSchemaAndObjectParts()
    {
        const string sql = "CREATE PROCEDURE dbo.Root AS EXEC audit.ProcessBatch;";

        var result = _service.Analyze(sql, 100);
        var dependency = Assert.Single(result.Dependencies, item => item.Kind == "procedure");

        Assert.Equal("audit", dependency.SchemaName);
        Assert.Equal("ProcessBatch", dependency.ObjectName);
        Assert.Null(dependency.DatabaseName);
    }

    [Fact]
    public void SchemaQualifiedScalarUserDefinedFunctionIsAFunctionDependency()
    {
        const string sql = "CREATE PROCEDURE dbo.Calculate AS SELECT audit.ufn_Total(10);";

        var result = _service.Analyze(sql, 100);
        var dependency = Assert.Single(result.Dependencies, item => item.Kind == "function");

        Assert.Equal("audit", dependency.SchemaName);
        Assert.Equal("ufn_Total", dependency.ObjectName);
    }

    [Fact]
    public void CteNameIsOnlyExcludedInsideItsStatementScope()
    {
        const string sql = "CREATE PROCEDURE dbo.ReadCteAndTable AS BEGIN; WITH SharedName AS (SELECT Id FROM dbo.SourceTable) SELECT Id FROM SharedName; SELECT Id FROM SharedName; END;";

        var result = _service.Analyze(sql, 100);

        Assert.Contains(result.Dependencies, item => item.Name == "dbo.SourceTable");
        Assert.Contains(result.Dependencies, item => item.Name == "SharedName");
        Assert.Contains(result.Lineage.Nodes, item => item.Name == "SharedName");
    }

    [Fact]
    public void InsertExecMarksLineageAsPartial()
    {
        const string sql = "CREATE PROCEDURE dbo.LoadFromProcedure AS INSERT INTO dbo.Target EXEC dbo.SourceProcedure;";

        var result = _service.Analyze(sql, 100);

        Assert.False(result.Lineage.IsComplete);
        Assert.Contains(result.Lineage.Notes, note => note.Contains("INSERT EXEC", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void DynamicSystemExecutorsMarkLineageAsPartial()
    {
        const string sql = "CREATE PROCEDURE dbo.DynamicRead AS EXEC sys.sp_prepare @handle OUTPUT, N'SELECT 1', N'@p int';";

        var result = _service.Analyze(sql, 100);

        Assert.False(result.Lineage.IsComplete);
    }

    [Fact]
    public void DynamicExecuteMarksDataLineageAsPartial()
    {
        const string sql = "CREATE PROCEDURE dbo.DynamicRead AS BEGIN DECLARE @sql nvarchar(100) = N'SELECT 1'; EXEC(@sql); END;";

        var result = _service.Analyze(sql, 100);

        Assert.False(result.Lineage.IsComplete);
        Assert.Contains(result.Lineage.Notes, note => note.Contains("SQL dinámico", StringComparison.OrdinalIgnoreCase));
    }
}
