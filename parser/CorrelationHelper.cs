using System.Diagnostics;
using System.Text.RegularExpressions;

namespace SqlAnalyzer;

internal static partial class CorrelationHelper
{
    public const string RequestIdHeader = "X-Request-Id";
    public const string TraceparentHeader = "traceparent";
    public const string SqlLengthItemKey = "parser.sql_length";
    public const string CompatibilityLevelItemKey = "parser.compatibility_level";

    private const int MaxRequestIdLength = 128;

    [GeneratedRegex("^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TraceparentRegex();

    public static string ResolveRequestId(string? rawHeader)
    {
        if (IsValidRequestId(rawHeader))
            return rawHeader!;

        return Guid.NewGuid().ToString("D");
    }

    public static bool IsValidRequestId(string? value)
    {
        if (string.IsNullOrEmpty(value) || value.Length > MaxRequestIdLength)
            return false;

        for (var i = 0; i < value.Length; i++)
        {
            var c = value[i];
            var isAllowed = (c >= 'A' && c <= 'Z') ||
                            (c >= 'a' && c <= 'z') ||
                            (c >= '0' && c <= '9') ||
                            c is '-' or '_' or '.';
            if (!isAllowed)
                return false;
        }

        return true;
    }

    public static string? ResolveTraceparent(string? rawHeader)
    {
        if (string.IsNullOrWhiteSpace(rawHeader))
            return null;

        var trimmed = rawHeader.Trim();
        return TraceparentRegex().IsMatch(trimmed)
            ? trimmed.ToLowerInvariant()
            : null;
    }

    public static string NormalizeRoute(PathString path)
    {
        var value = path.Value;
        if (string.Equals(value, "/analyze", StringComparison.OrdinalIgnoreCase))
            return "/analyze";
        if (string.Equals(value, "/health", StringComparison.OrdinalIgnoreCase))
            return "/health";
        if (string.Equals(value, "/health/live", StringComparison.OrdinalIgnoreCase))
            return "/health/live";
        if (string.Equals(value, "/metrics", StringComparison.OrdinalIgnoreCase))
            return "/metrics";
        return "/other";
    }

    public static void UseCorrelationAndRequestLogging(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            var requestIdHeader = context.Request.Headers[RequestIdHeader];
            var requestId = ResolveRequestId(requestIdHeader.Count > 0 ? requestIdHeader[0] : null);
            var traceparentHeader = context.Request.Headers[TraceparentHeader];
            var traceparent = ResolveTraceparent(traceparentHeader.Count > 0 ? traceparentHeader[0] : null);
            var route = NormalizeRoute(context.Request.Path);

            context.TraceIdentifier = requestId;
            context.Response.Headers[RequestIdHeader] = requestId;

            var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("SqlAnalyzer.Http");
            var metrics = context.RequestServices.GetRequiredService<ParserMetrics>();
            var startedAt = Stopwatch.GetTimestamp();

            var scopeState = new Dictionary<string, object>(2, StringComparer.Ordinal)
            {
                ["request_id"] = requestId
            };
            if (traceparent is not null)
                scopeState["traceparent"] = traceparent;

            using (logger.BeginScope(scopeState))
            {
                try
                {
                    await next(context).ConfigureAwait(false);
                }
                catch (BadHttpRequestException badRequest) when (badRequest.StatusCode == StatusCodes.Status413PayloadTooLarge)
                {
                    if (string.Equals(route, "/analyze", StringComparison.Ordinal))
                        metrics.RecordError("payload_too_large");

                    if (!context.Response.HasStarted)
                        context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
                }
                finally
                {
                    var elapsedMs = Math.Round(Stopwatch.GetElapsedTime(startedAt).TotalMilliseconds, 3);
                    var sqlLength = context.Items.TryGetValue(SqlLengthItemKey, out var lenObj) && lenObj is int len ? len : 0;
                    var compatLevel = context.Items.TryGetValue(CompatibilityLevelItemKey, out var levelObj) && levelObj is int lvl ? lvl : 0;

                    LogRequestCompleted(
                        logger,
                        requestId,
                        traceparent ?? string.Empty,
                        context.Request.Method,
                        route,
                        context.Response.StatusCode,
                        elapsedMs,
                        sqlLength,
                        compatLevel);
                }
            }
        });
    }

    [LoggerMessage(
        EventId = 1000,
        Level = LogLevel.Information,
        Message = "HTTP request completed request_id={request_id} traceparent={traceparent} method={method} route={route} status={status} elapsed_ms={elapsed_ms} sql_length={sql_length} compatibility_level={compatibility_level}")]
    private static partial void LogRequestCompleted(
        ILogger logger,
        string request_id,
        string traceparent,
        string method,
        string route,
        int status,
        double elapsed_ms,
        int sql_length,
        int compatibility_level);
}
