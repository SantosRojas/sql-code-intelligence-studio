using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public sealed class QualityAnalyzerTests
{
    private readonly AnalysisService _service = new();

    [Theory]
    [InlineData("SELECT Id FROM dbo.Orders WHERE Id = 1;")]
    [InlineData("UPDATE dbo.Orders SET Total = 10 WHERE Id = 2;")]
    [InlineData("DELETE FROM dbo.Orders WHERE Id = 3;")]
    public void CleanStatementsProduceNoQualityFindings(string sql)
    {
        var result = _service.Analyze(sql, 150);

        Assert.True(result.IsValid);
        Assert.Empty(result.QualityFindings);
    }

    [Fact]
    public void SelectStarIsReportedAsStyleWarning()
    {
        var result = _service.Analyze("SELECT * FROM dbo.Orders;", 150);

        var finding = Assert.Single(result.QualityFindings);
        Assert.Equal("SQL001", finding.Code);
        Assert.Equal("warning", finding.Severity);
        Assert.Equal("estilo", finding.Category);
        Assert.Equal(1, finding.Line);
        Assert.Contains("SELECT *", finding.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("SELECT Id FROM dbo.Orders WITH (NOLOCK);")]
    [InlineData("SELECT Id FROM dbo.Orders WITH (READUNCOMMITTED);")]
    public void DirtyReadHintsAreReportedAsConcurrencyWarnings(string sql)
    {
        var result = _service.Analyze(sql, 150);

        var finding = Assert.Single(result.QualityFindings);
        Assert.Equal("SQL002", finding.Code);
        Assert.Equal("warning", finding.Severity);
        Assert.Equal("concurrencia", finding.Category);
        Assert.Contains("NOLOCK", finding.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("UPDATE dbo.Orders SET Total = 10;", "UPDATE")]
    [InlineData("DELETE FROM dbo.Orders;", "DELETE")]
    public void UpdateOrDeleteWithoutWhereIsReportedAsIntegrityWarning(string sql, string keyword)
    {
        var result = _service.Analyze(sql, 150);

        var finding = Assert.Single(result.QualityFindings, item => item.Code == "SQL003");
        Assert.Equal("warning", finding.Severity);
        Assert.Equal("integridad", finding.Category);
        Assert.Contains(keyword, finding.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void CursorDeclarationIsReportedAsPerformanceSuggestion()
    {
        var result = _service.Analyze(
            "DECLARE order_cursor CURSOR FOR SELECT Id FROM dbo.Orders;",
            150);

        var finding = Assert.Single(result.QualityFindings, item => item.Code == "SQL004");
        Assert.Equal("info", finding.Severity);
        Assert.Equal("rendimiento", finding.Category);
        Assert.Contains("cursor", finding.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void LegacyRaiserrorIsReportedAsModernizationSuggestion()
    {
        var result = _service.Analyze("RAISERROR('Error de prueba', 16, 1);", 150);

        var finding = Assert.Single(result.QualityFindings, item => item.Code == "SQL005");
        Assert.Equal("info", finding.Severity);
        Assert.Equal("modernizacion", finding.Category);
        Assert.Contains("THROW", finding.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void FindingsAreSortedByLocationAcrossStatements()
    {
        var sql = """
            SELECT * FROM dbo.Orders;
            DELETE FROM dbo.Orders;
            SELECT * FROM dbo.Customers WITH (NOLOCK);
            """;

        var findings = _service.Analyze(sql, 150).QualityFindings;

        Assert.Equal(4, findings.Count);
        Assert.Equal([1, 2, 3, 3], findings.Select(item => item.Line).ToArray());
        Assert.Equal("SQL001", findings[0].Code);
        Assert.Equal("SQL003", findings[1].Code);
        Assert.Contains(findings, item => item.Line == 3 && item.Code == "SQL001");
        Assert.Contains(findings, item => item.Line == 3 && item.Code == "SQL002");
    }

    [Fact]
    public void FindingsAreBoundedToAvoidOversizedResponses()
    {
        var sql = string.Join('\n', Enumerable.Repeat("SELECT * FROM dbo.Orders;", 130));

        var findings = _service.Analyze(sql, 150).QualityFindings;

        Assert.Equal(QualityAnalyzer.MaxFindings, findings.Count);
        for (var i = 1; i < findings.Count; i++)
        {
            Assert.True(findings[i - 1].Line <= findings[i].Line);
        }
    }

    [Fact]
    public void SyntaxErrorsStillReturnBestEffortFindingsWithoutThrowing()
    {
        var result = _service.Analyze("SELECT * FROM WHERE;", 150);

        Assert.False(result.IsValid);
        Assert.NotEmpty(result.Diagnostics);
    }
}
