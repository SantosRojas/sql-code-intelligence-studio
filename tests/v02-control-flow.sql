/*
  SQL Code Intelligence Studio v0.2 - Control-flow sample
  Compatible with the SQL Server 2008 grammar (T-SQL compatibility 100).
  This script is intended for parsing/visualization only. Do not execute it
  against a production database without adapting the objects and test data.
*/
CREATE PROCEDURE dbo.SCI_v02_ControlFlowSample
    @DocumentId INT,
    @Attempt INT = 0
AS
BEGIN
    SET NOCOUNT ON;

    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.Documento WHERE DocumentoId = @DocumentId)
        BEGIN
            UPDATE dbo.Documento
            SET Estado = 'PROCESADO'
            WHERE DocumentoId = @DocumentId;

            EXEC dbo.SCI_v02_UpdateInventory @DocumentId;
        END
        ELSE
        BEGIN
            RAISERROR ('Documento no encontrado', 16, 1);
        END;

        WHILE @Attempt < 3
        BEGIN
            SET @Attempt = @Attempt + 1;

            IF @Attempt = 2
                CONTINUE;

            IF @Attempt = 3
                BREAK;

            SELECT @Attempt AS AttemptNumber;
        END;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0
            ROLLBACK TRANSACTION;

        DECLARE @ErrorMessage NVARCHAR(4000);
        SELECT @ErrorMessage = ERROR_MESSAGE();
        RAISERROR (@ErrorMessage, 16, 1);
    END CATCH;
END;
GO
