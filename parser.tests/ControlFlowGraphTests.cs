using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public sealed class ControlFlowGraphTests
{
    private readonly AnalysisService _service = new();

    [Fact]
    public void IfElseCreatesTwoLabeledBranchesAndReconnectsFollowingStatement()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowIf AS
            BEGIN
                IF 1 = 1
                BEGIN
                    SELECT 1;
                END
                ELSE
                BEGIN
                    SELECT 2;
                END;
                SELECT 3;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Nodes, node => node.Kind == "decision" && node.Title == "Condición IF");
        Assert.Contains(result.Edges, edge => edge.Label == "Sí" && edge.Kind == "branch");
        Assert.Contains(result.Edges, edge => edge.Label == "No" && edge.Kind == "branch");
        Assert.Contains(result.Edges, edge => edge.Target == result.Nodes.Last(node => node.Title == "Consulta SELECT").Id);
        Assert.True(result.IsFlowComplete);
    }

    [Fact]
    public void WhileCreatesBackEdgeAndFalseExit()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowWhile AS
            BEGIN
                DECLARE @i int;
                SET @i = 0;
                WHILE @i < 3
                BEGIN
                    SET @i = @i + 1;
                END;
                SELECT @i;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        var condition = Assert.Single(result.Nodes, node => node.Title == "Condición WHILE");
        Assert.Contains(result.Edges, edge => edge.Source == condition.Id && edge.Label == "Sí");
        Assert.Contains(result.Edges, edge => edge.Source == condition.Id && edge.Label == "No");
        Assert.Contains(result.Edges, edge => edge.Target == condition.Id && edge.Kind == "loop");
    }

    [Fact]
    public void TryCatchCreatesExceptionPathAndNormalMerge()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowTryCatch AS
            BEGIN
                BEGIN TRY
                    BEGIN TRANSACTION;
                    SELECT 1;
                    COMMIT TRANSACTION;
                END TRY
                BEGIN CATCH
                    IF @@TRANCOUNT > 0
                        ROLLBACK TRANSACTION;
                    RAISERROR ('failed', 16, 1);
                END CATCH;
                SELECT 2;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Nodes, node => node.Title == "Bloque TRY / CATCH");
        Assert.Contains(result.Edges, edge => edge.Kind == "exception" && edge.Label!.Contains("CATCH", StringComparison.Ordinal));
        Assert.DoesNotContain(result.Edges, edge => edge.Source == result.Nodes.Single(node => node.Title == "Bloque TRY / CATCH").Id && edge.Label!.Contains("CATCH", StringComparison.Ordinal));
        Assert.Contains(result.Nodes, node => node.Kind == "merge" && node.IsSynthetic);
    }

    [Fact]
    public void BreakAndContinueAreRoutedToLoopControl()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowLoopTransfer AS
            BEGIN
                DECLARE @i int;
                SET @i = 0;
                WHILE @i < 10
                BEGIN
                    SET @i = @i + 1;
                    IF @i = 3 CONTINUE;
                    IF @i = 7 BREAK;
                END;
                SELECT @i;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Edges, edge => edge.Label == "CONTINUE" && edge.Kind == "loop");
        Assert.Contains(result.Edges, edge => edge.Label == "BREAK" && edge.Kind == "branch");
    }

    [Fact]
    public void ReturningBranchIsMarkedAsPotentiallyUnreachableAfterTheIf()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowThrow AS
            BEGIN
                RETURN;
                SELECT 2;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.Contains(result.Notes, note => note.Contains("inalcanzable", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void ExplicitThrowInsideTryRoutesToCatch()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowThrowCatch AS
            BEGIN
                BEGIN TRY
                    THROW 50001, 'failure', 1;
                END TRY
                BEGIN CATCH
                    SELECT ERROR_NUMBER();
                END CATCH;
                SELECT 2;
            END;
            """;

        var result = _service.Analyze(sql, 110);

        Assert.True(result.IsValid);
        var throwNode = Assert.Single(result.Nodes, node => node.Title == "Lanzamiento THROW");
        var catchEntry = result.Nodes.First(node => node.Title == "Consulta SELECT" && node.LineStart > throwNode.LineStart);
        Assert.Contains(result.Edges, edge => edge.Source == throwNode.Id && edge.Target == catchEntry.Id && edge.Kind == "exception");
    }

    [Fact]
    public void UnhandledThrowHasAnExplicitExceptionExit()
    {
        const string sql = "CREATE PROCEDURE dbo.FlowUnhandled AS THROW 50001, 'failure', 1;";

        var result = _service.Analyze(sql, 110);

        Assert.True(result.IsValid);
        Assert.Contains(result.Nodes, node => node.Title == "Salida por excepción" && node.IsSynthetic);
        Assert.Contains(result.Edges, edge => edge.Kind == "exception" && edge.Label == "THROW");
    }



    [Fact]
    public void StaticExecuteTargetIsRecognizedButDynamicExecuteMarksFlowPartial()
    {
        const string staticSql = "CREATE PROCEDURE dbo.FlowStaticExec AS EXEC dbo.OtherProcedure;";
        const string dynamicSql = "CREATE PROCEDURE dbo.FlowDynamicExec AS BEGIN DECLARE @sql NVARCHAR(100) = N'SELECT 1'; EXEC(@sql); END;";

        var staticResult = _service.Analyze(staticSql, 100);
        var dynamicResult = _service.Analyze(dynamicSql, 100);

        Assert.True(staticResult.IsValid);
        Assert.True(staticResult.IsFlowComplete);
        Assert.Contains(staticResult.Nodes, node => node.Kind == "call");
        Assert.True(dynamicResult.IsValid);
        Assert.False(dynamicResult.IsFlowComplete);
        Assert.Contains(dynamicResult.Notes, note => note.Contains("EXEC", StringComparison.Ordinal));
    }

    [Fact]
    public void GotoIsMarkedAsPartialInsteadOfInventingAnEdge()
    {
        const string sql = """
            CREATE PROCEDURE dbo.FlowGoto AS
            BEGIN
                GOTO Finished;
                SELECT 1;
            Finished:
                SELECT 2;
            END;
            """;

        var result = _service.Analyze(sql, 100);

        Assert.True(result.IsValid);
        Assert.False(result.IsFlowComplete);
        Assert.Contains(result.Nodes, node => node.Kind == "unresolved" && node.Title.Contains("GOTO", StringComparison.Ordinal));
        Assert.Contains(result.Notes, note => note.Contains("GOTO", StringComparison.Ordinal));
    }

    [Fact]
    public void ViewAndInlineFunctionExposeTheirSelectQuery()
    {
        const string viewSql = "CREATE VIEW dbo.vw_flow AS SELECT 1 AS Value;";
        const string functionSql = "CREATE FUNCTION dbo.fn_flow() RETURNS TABLE AS RETURN (SELECT 1 AS Value);";

        var viewResult = _service.Analyze(viewSql, 100);
        var functionResult = _service.Analyze(functionSql, 100);

        Assert.True(viewResult.IsValid);
        Assert.Contains(viewResult.Nodes, node => node.Kind == "query" && node.Title == "Consulta SELECT");
        Assert.True(functionResult.IsValid);
        Assert.Contains(functionResult.Nodes, node => node.Kind == "query" && node.Title == "Consulta SELECT");
    }

}
