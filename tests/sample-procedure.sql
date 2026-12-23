CREATE PROCEDURE dbo.sp_ProcesarVentaDemo
    @VentaID int
AS
BEGIN
    SET NOCOUNT ON;

    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.Ventas WHERE VentaID = @VentaID)
        BEGIN
            UPDATE dbo.Ventas
            SET Estado = 'PROCESADA'
            WHERE VentaID = @VentaID;

            EXEC dbo.sp_ActualizarInventario @VentaID;
        END
        ELSE
        BEGIN
            THROW 50001, 'Venta no encontrada', 1;
        END;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0
            ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;
GO
