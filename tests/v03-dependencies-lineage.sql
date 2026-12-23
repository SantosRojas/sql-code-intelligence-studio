/*
  Fixture de análisis estático para SQL Code Intelligence Studio v0.3.
  Es un ejemplo didáctico: sustituye los nombres por objetos existentes antes
  de ejecutarlo en una base de pruebas. La app solo analiza este texto; no lo ejecuta.
*/
CREATE PROCEDURE dbo.usp_LoadSalesSummary
    @BatchId INT
AS
BEGIN
    SET NOCOUNT ON;

    ;WITH SourceRows AS
    (
        SELECT
            s.SaleId,
            dbo.ufn_CalculateNetAmount(s.GrossAmount) AS NetAmount
        FROM stage.Sales AS s
        WHERE s.BatchId = @BatchId
    )
    INSERT INTO mart.SalesSummary (SaleId, NetAmount, BatchId)
    SELECT SaleId, NetAmount, @BatchId
    FROM SourceRows;

    EXEC audit.usp_RegisterBatch @BatchId = @BatchId;
END;
GO

CREATE PROCEDURE audit.usp_RegisterBatch
    @BatchId INT
AS
BEGIN
    INSERT INTO audit.BatchLog (BatchId, RegisteredAt)
    SELECT @BatchId, GETDATE();
END;
GO
