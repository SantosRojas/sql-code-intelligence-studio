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

        if (!int.TryParse(rawSeconds.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds))
            throw new InvalidOperationException($"PARSER_ANALYZE_TIMEOUT_SECONDS '{rawSeconds}' is not an integer.");

        if (seconds < MinAnalyzeTimeoutSeconds || seconds > MaxAnalyzeTimeoutSeconds)
            throw new InvalidOperationException(
                $"PARSER_ANALYZE_TIMEOUT_SECONDS must be between {MinAnalyzeTimeoutSeconds} and {MaxAnalyzeTimeoutSeconds}.");

        return TimeSpan.FromSeconds(seconds);
    }

    public static int ResolveMaxConcurrentAnalyses(string? rawCount)
    {
        if (string.IsNullOrWhiteSpace(rawCount))
            return DefaultMaxConcurrentAnalyses;

        if (!int.TryParse(rawCount.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var count))
            throw new InvalidOperationException($"PARSER_MAX_CONCURRENT_ANALYSES '{rawCount}' is not an integer.");

        if (count < MinMaxConcurrentAnalyses || count > MaxMaxConcurrentAnalyses)
            throw new InvalidOperationException(
                $"PARSER_MAX_CONCURRENT_ANALYSES must be between {MinMaxConcurrentAnalyses} and {MaxMaxConcurrentAnalyses}.");

        return count;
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
        CancellationToken requestAborted,
        AnalysisCache? cache = null)
    {
        var sqlLength = request.Sql?.Length ?? 0;
        httpContext.Items[CorrelationHelper.SqlLengthItemKey] = sqlLength;
        httpContext.Items[CorrelationHelper.CompatibilityLevelItemKey] = request.CompatibilityLevel;

        if (string.IsNullOrWhiteSpace(request.Sql))
        {
            metrics.RecordError("empty_sql");
            return ErrorResponse(StatusCodes.Status400BadRequest, "EMPTY_SQL", "El código SQL está vacío.");
        }

        if (request.Sql.Length > MaxSqlCharacters)
        {
            metrics.RecordError("payload_too_large");
            return ErrorResponse(StatusCodes.Status413PayloadTooLarge, "SQL_TOO_LARGE", "El código SQL supera el tamaño máximo permitido.");
        }

        if (!Array.Exists(AnalysisService.SupportedCompatibilityLevels, level => level == request.CompatibilityLevel))
        {
            metrics.RecordError("unsupported_compatibility_level");
            return ErrorResponse(StatusCodes.Status400BadRequest, "UNSUPPORTED_COMPATIBILITY_LEVEL", "Nivel de compatibilidad T-SQL no soportado.");
        }

        if (requestAborted.IsCancellationRequested)
        {
            metrics.RecordError("client_cancelled");
            return ErrorResponse(StatusClientClosedRequest, "CLIENT_CLOSED_REQUEST", "La solicitud fue cancelada por el cliente.");
        }

        string? cacheKey = null;
        if (cache is { Enabled: true })
        {
            cacheKey = AnalysisCache.ComputeKey(request.Sql, request.CompatibilityLevel);
            if (cache.TryGet(cacheKey, out var cached))
            {
                metrics.RecordCacheLookup(hit: true);
                metrics.RecordAnalysis(request.CompatibilityLevel, cached.IsValid, TimeSpan.Zero);
                return Results.Ok(cached);
            }
            metrics.RecordCacheLookup(hit: false);
        }

        using var timeoutCts = new CancellationTokenSource(options.AnalyzeTimeout);
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(requestAborted, timeoutCts.Token);

        var slotOwnedByCaller = false;
        Task<AnalyzeResponse>? analysisTask = null;
        try
        {
            // Queueing for a slot counts toward the request timeout so bursts stay bounded.
            await concurrencyLimiter.WaitAsync(linkedCts.Token).ConfigureAwait(false);
            slotOwnedByCaller = true;

            var startedAt = Stopwatch.GetTimestamp();
            analysisTask = Task.Run(
                () => service.Analyze(request.Sql, request.CompatibilityLevel, linkedCts.Token),
                linkedCts.Token);
            // From this point the slot is released only when the analysis task actually
            // completes, even if this request already timed out. ScriptDom parsing is not
            // cooperatively cancellable, so releasing earlier would let timed-out analyses
            // accumulate in the background and bypass the concurrency cap.
            slotOwnedByCaller = false;

            var response = await analysisTask.WaitAsync(linkedCts.Token).ConfigureAwait(false);
            var elapsed = Stopwatch.GetElapsedTime(startedAt);
            metrics.RecordAnalysis(request.CompatibilityLevel, response.IsValid, elapsed);
            if (cacheKey is not null)
                cache!.Set(cacheKey, response);
            return Results.Ok(response);
        }
        catch (OperationCanceledException) when (requestAborted.IsCancellationRequested)
        {
            metrics.RecordError("client_cancelled");
            return ErrorResponse(StatusClientClosedRequest, "CLIENT_CLOSED_REQUEST", "La solicitud fue cancelada por el cliente.");
        }
        catch (OperationCanceledException) when (timeoutCts.IsCancellationRequested)
        {
            metrics.RecordError("timeout");
            LogAnalysisTimedOut(logger, sqlLength, request.CompatibilityLevel, options.AnalyzeTimeout.TotalSeconds);
            return ErrorResponse(
                StatusCodes.Status504GatewayTimeout,
                "ANALYZE_TIMEOUT",
                "El análisis excedió el tiempo máximo permitido.");
        }
        catch (Exception exception)
        {
            metrics.RecordError("internal_error");
            LogAnalysisFailed(logger, exception, sqlLength, request.CompatibilityLevel);
            return ErrorResponse(
                StatusCodes.Status422UnprocessableEntity,
                "ANALYSIS_FAILED",
                "No fue posible analizar el código SQL.");
        }
        finally
        {
            if (slotOwnedByCaller)
                concurrencyLimiter.Release();
            else if (analysisTask is not null)
                ReleaseSlotWhenCompleted(concurrencyLimiter, analysisTask);
        }
    }

    internal static IResult ErrorResponse(int statusCode, string code, string message) =>
        Results.Json(new { code, message }, statusCode: statusCode);

    internal static void ReleaseSlotWhenCompleted(AnalysisConcurrencyLimiter limiter, Task task)
    {
        if (task.IsCompleted)
        {
            _ = task.Exception;
            limiter.Release();
            return;
        }

        _ = task.ContinueWith(
            static (completed, state) =>
            {
                _ = completed.Exception;
                ((AnalysisConcurrencyLimiter)state!).Release();
            },
            limiter,
            CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default);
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
