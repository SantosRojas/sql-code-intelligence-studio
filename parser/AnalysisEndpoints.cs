using System.Diagnostics;
using System.Globalization;

namespace SqlAnalyzer;

internal sealed record ParserOptions(TimeSpan AnalyzeTimeout)
{
    public const int DefaultAnalyzeTimeoutSeconds = 25;
    public const int MinAnalyzeTimeoutSeconds = 1;
    public const int MaxAnalyzeTimeoutSeconds = 300;
    public const int DefaultMaxConcurrentAnalyses = 2;
    public const int MinMaxConcurrentAnalyses = 1;
    public const int MaxMaxConcurrentAnalyses = 16;

    public int MaxConcurrentAnalyses { get; init; } = DefaultMaxConcurrentAnalyses;

    public static ParserOptions FromEnvironment() =>
        new(ResolveAnalyzeTimeout(Environment.GetEnvironmentVariable("PARSER_ANALYZE_TIMEOUT_SECONDS")))
        {
            MaxConcurrentAnalyses = ResolveMaxConcurrentAnalyses(
                Environment.GetEnvironmentVariable("PARSER_MAX_CONCURRENT_ANALYSES")),
        };

    public static TimeSpan ResolveAnalyzeTimeout(string? rawSeconds)
    {
        if (string.IsNullOrWhiteSpace(rawSeconds))
            return TimeSpan.FromSeconds(DefaultAnalyzeTimeoutSeconds);

        if (int.TryParse(rawSeconds.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds) &&
            seconds > 0)
        {
            var clamped = Math.Clamp(seconds, MinAnalyzeTimeoutSeconds, MaxAnalyzeTimeoutSeconds);
            return TimeSpan.FromSeconds(clamped);
        }

        return TimeSpan.FromSeconds(DefaultAnalyzeTimeoutSeconds);
    }

    public static int ResolveMaxConcurrentAnalyses(string? rawCount)
    {
        if (string.IsNullOrWhiteSpace(rawCount))
            return DefaultMaxConcurrentAnalyses;

        if (int.TryParse(rawCount.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var count) &&
            count > 0)
        {
            return Math.Clamp(count, MinMaxConcurrentAnalyses, MaxMaxConcurrentAnalyses);
        }

        return DefaultMaxConcurrentAnalyses;
    }
}

internal static partial class AnalysisEndpoints
{
    private const int MaxSqlCharacters = 1_000_000;
    private const int StatusClientClosedRequest = 499;

    public static async Task<IResult> Analyze(
        AnalyzeRequest request,
        AnalysisService service,
        ParserMetrics metrics,
        ParserOptions options,
        AnalysisConcurrencyLimiter concurrencyLimiter,
        HttpContext httpContext,
        ILogger<AnalysisService> logger,
        CancellationToken requestAborted)
    {
        var sqlLength = request.Sql?.Length ?? 0;
        httpContext.Items[CorrelationHelper.SqlLengthItemKey] = sqlLength;
        httpContext.Items[CorrelationHelper.CompatibilityLevelItemKey] = request.CompatibilityLevel;

        if (string.IsNullOrWhiteSpace(request.Sql))
        {
            metrics.RecordError("empty_sql");
            return Results.BadRequest(new { error = "El código SQL está vacío." });
        }

        if (request.Sql.Length > MaxSqlCharacters)
        {
            metrics.RecordError("payload_too_large");
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }

        if (!Array.Exists(AnalysisService.SupportedCompatibilityLevels, level => level == request.CompatibilityLevel))
        {
            metrics.RecordError("unsupported_compatibility_level");
            return Results.BadRequest(new { error = "Nivel de compatibilidad T-SQL no soportado." });
        }

        if (requestAborted.IsCancellationRequested)
        {
            metrics.RecordError("client_cancelled");
            return Results.StatusCode(StatusClientClosedRequest);
        }

        using var timeoutCts = new CancellationTokenSource(options.AnalyzeTimeout);
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(requestAborted, timeoutCts.Token);

        var acquiredSlot = false;
        Task<AnalyzeResponse>? analysisTask = null;
        try
        {
            // Queueing for a slot counts toward the request timeout so bursts stay bounded.
            await concurrencyLimiter.WaitAsync(linkedCts.Token).ConfigureAwait(false);
            acquiredSlot = true;

            var startedAt = Stopwatch.GetTimestamp();
            analysisTask = Task.Run(
                () => service.Analyze(request.Sql, request.CompatibilityLevel, linkedCts.Token),
                linkedCts.Token);

            var response = await analysisTask.WaitAsync(linkedCts.Token).ConfigureAwait(false);
            var elapsed = Stopwatch.GetElapsedTime(startedAt);
            metrics.RecordAnalysis(request.CompatibilityLevel, response.IsValid, elapsed);
            return Results.Ok(response);
        }
        catch (OperationCanceledException) when (requestAborted.IsCancellationRequested)
        {
            ObserveFaultedTask(analysisTask);
            metrics.RecordError("client_cancelled");
            return Results.StatusCode(StatusClientClosedRequest);
        }
        catch (OperationCanceledException) when (timeoutCts.IsCancellationRequested)
        {
            ObserveFaultedTask(analysisTask);
            metrics.RecordError("timeout");
            LogAnalysisTimedOut(logger, sqlLength, request.CompatibilityLevel, options.AnalyzeTimeout.TotalSeconds);
            return Results.Problem(
                "El análisis excedió el tiempo máximo permitido.",
                statusCode: StatusCodes.Status504GatewayTimeout);
        }
        catch (Exception exception)
        {
            metrics.RecordError("internal_error");
            LogAnalysisFailed(logger, exception, sqlLength, request.CompatibilityLevel);
            return Results.Problem(
                "No fue posible analizar el código SQL.",
                statusCode: StatusCodes.Status422UnprocessableEntity);
        }
        finally
        {
            if (acquiredSlot)
                concurrencyLimiter.Release();
        }
    }

    private static void ObserveFaultedTask(Task? task)
    {
        if (task is not null && !task.IsCompleted)
        {
            _ = task.ContinueWith(
                static t => _ = t.Exception,
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }
    }

    [LoggerMessage(
        EventId = 1001,
        Level = LogLevel.Warning,
        Message = "T-SQL analysis timed out sql_length={sql_length} compatibility_level={compatibility_level} timeout_seconds={timeout_seconds}")]
    private static partial void LogAnalysisTimedOut(
        ILogger logger,
        int sql_length,
        int compatibility_level,
        double timeout_seconds);

    [LoggerMessage(
        EventId = 1002,
        Level = LogLevel.Error,
        Message = "Error analyzing T-SQL sql_length={sql_length} compatibility_level={compatibility_level}")]
    private static partial void LogAnalysisFailed(
        ILogger logger,
        Exception exception,
        int sql_length,
        int compatibility_level);
}
