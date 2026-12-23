using Microsoft.AspNetCore.Http;
using SqlAnalyzer;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<AnalysisService>();

var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok", service = "sql-code-intelligence-parser" }));
app.MapPost("/analyze", AnalysisEndpoints.Analyze);
app.Run();

internal static class AnalysisEndpoints
{
    public static IResult Analyze(
        AnalyzeRequest request,
        AnalysisService service,
        ILogger<AnalysisService> logger)
    {
        if (string.IsNullOrWhiteSpace(request.Sql))
            return Results.BadRequest(new { error = "El código SQL está vacío." });

        if (request.Sql.Length > 1_000_000)
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);

        if (!AnalysisService.SupportedCompatibilityLevels.Contains(request.CompatibilityLevel))
            return Results.BadRequest(new { error = "Nivel de compatibilidad T-SQL no soportado." });

        try
        {
            return Results.Ok(service.Analyze(request.Sql, request.CompatibilityLevel));
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Error al analizar T-SQL");
            return Results.Problem(
                "No fue posible analizar el código SQL.",
                statusCode: StatusCodes.Status422UnprocessableEntity);
        }
    }
}
