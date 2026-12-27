using SqlAnalyzer;

if (Array.Exists(args, static arg => string.Equals(arg, "--healthcheck", StringComparison.Ordinal)))
{
    return await HealthCheckRunner.RunAsync().ConfigureAwait(false);
}

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(static options =>
{
    // Matches the API limit: 1M SQL characters can exceed 2 MB once UTF-8 and JSON escaping apply.
    options.Limits.MaxRequestBodySize = 6 * 1024 * 1024;
});

builder.Logging.ClearProviders();
// Keep structured application logs while avoiding per-healthcheck framework noise.
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
builder.Logging.AddJsonConsole(static options =>
{
    options.IncludeScopes = true;
    options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
    options.UseUtcTimestamp = true;
});

builder.Services.AddSingleton<AnalysisService>();
builder.Services.AddSingleton<ParserMetrics>();
builder.Services.AddSingleton(ParserOptions.FromEnvironment());
builder.Services.AddSingleton<AnalysisConcurrencyLimiter>();
builder.Services.AddSingleton(
    new AnalysisCache(AnalysisCache.ResolveMaxEntries(
        Environment.GetEnvironmentVariable("PARSER_CACHE_MAX_ENTRIES"))));

var app = builder.Build();
app.UseCorrelationAndRequestLogging();

static IResult HealthResponse() =>
    Results.Ok(new { status = "ok", service = "sql-code-intelligence-parser" });

app.MapGet("/health", HealthResponse);
app.MapGet("/health/live", HealthResponse);
app.MapGet("/metrics", static (ParserMetrics metrics) =>
    Results.Text(metrics.RenderPrometheus(), ParserMetrics.ContentType));
app.MapPost("/analyze", AnalysisEndpoints.Analyze);

await app.RunAsync().ConfigureAwait(false);
return 0;
