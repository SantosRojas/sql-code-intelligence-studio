using System.Collections.Concurrent;
using System.Globalization;
using System.Text;

namespace SqlAnalyzer;

internal sealed class ParserMetrics
{
    public const string ContentType = "text/plain; version=0.0.4; charset=utf-8";

    private static readonly double[] DurationBuckets =
    [
        0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 25.0
    ];

    private static readonly string[] DurationBucketLabels =
    [
        "0.001", "0.005", "0.01", "0.025", "0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10", "25"
    ];

    private readonly ConcurrentDictionary<(string CompatibilityLevel, string Valid), long> _analyzeRequests = new();
    private readonly ConcurrentDictionary<string, long> _analyzeErrors = new(StringComparer.Ordinal);
    private long _cacheHits;
    private long _cacheMisses;
    private readonly Lock _histogramLock = new();
    private readonly long[] _durationBucketCounts = new long[DurationBuckets.Length];
    private long _durationCount;
    private double _durationSumSeconds;

    public void RecordAnalysis(int compatibilityLevel, bool isValid, TimeSpan duration)
    {
        var levelLabel = NormalizeCompatibilityLevel(compatibilityLevel);
        var validLabel = isValid ? "true" : "false";
        _analyzeRequests.AddOrUpdate((levelLabel, validLabel), 1L, static (_, current) => current + 1L);

        var seconds = Math.Max(0d, duration.TotalSeconds);
        lock (_histogramLock)
        {
            _durationCount++;
            _durationSumSeconds += seconds;
            for (var i = 0; i < DurationBuckets.Length; i++)
            {
                if (seconds <= DurationBuckets[i])
                    _durationBucketCounts[i]++;
            }
        }
    }

    public void RecordError(string reason)
    {
        var normalized = NormalizeErrorReason(reason);
        _analyzeErrors.AddOrUpdate(normalized, 1L, static (_, current) => current + 1L);
    }

    public void RecordCacheLookup(bool hit)
    {
        if (hit)
            Interlocked.Increment(ref _cacheHits);
        else
            Interlocked.Increment(ref _cacheMisses);
    }

    public string RenderPrometheus()
    {
        var sb = new StringBuilder(1024);

        sb.Append("# HELP analyze_requests_total Total number of completed T-SQL analysis requests.\n");
        sb.Append("# TYPE analyze_requests_total counter\n");
        var requestEntries = _analyzeRequests.ToArray();
        Array.Sort(requestEntries, static (left, right) =>
        {
            var levelCompare = StringComparer.Ordinal.Compare(left.Key.CompatibilityLevel, right.Key.CompatibilityLevel);
            return levelCompare != 0
                ? levelCompare
                : StringComparer.Ordinal.Compare(left.Key.Valid, right.Key.Valid);
        });
        for (var i = 0; i < requestEntries.Length; i++)
        {
            var entry = requestEntries[i];
            sb.Append(
                CultureInfo.InvariantCulture,
                $"analyze_requests_total{{compatibility_level=\"{entry.Key.CompatibilityLevel}\",valid=\"{entry.Key.Valid}\"}} {entry.Value}\n");
        }

        sb.Append("# HELP analyze_duration_seconds Duration of T-SQL analysis in seconds.\n");
        sb.Append("# TYPE analyze_duration_seconds histogram\n");
        long[] bucketSnapshot = new long[DurationBuckets.Length];
        long countSnapshot;
        double sumSnapshot;
        lock (_histogramLock)
        {
            Array.Copy(_durationBucketCounts, bucketSnapshot, DurationBuckets.Length);
            countSnapshot = _durationCount;
            sumSnapshot = _durationSumSeconds;
        }

        for (var i = 0; i < DurationBucketLabels.Length; i++)
        {
            sb.Append(
                CultureInfo.InvariantCulture,
                $"analyze_duration_seconds_bucket{{le=\"{DurationBucketLabels[i]}\"}} {bucketSnapshot[i]}\n");
        }

        sb.Append(CultureInfo.InvariantCulture, $"analyze_duration_seconds_bucket{{le=\"+Inf\"}} {countSnapshot}\n");
        sb.Append(CultureInfo.InvariantCulture, $"analyze_duration_seconds_sum {sumSnapshot:0.######}\n");
        sb.Append(CultureInfo.InvariantCulture, $"analyze_duration_seconds_count {countSnapshot}\n");

        sb.Append("# HELP analyze_cache_lookups_total Total analysis cache lookups by result.\n");
        sb.Append("# TYPE analyze_cache_lookups_total counter\n");
        sb.Append(CultureInfo.InvariantCulture, $"analyze_cache_lookups_total{{result=\"hit\"}} {Interlocked.Read(ref _cacheHits)}\n");
        sb.Append(CultureInfo.InvariantCulture, $"analyze_cache_lookups_total{{result=\"miss\"}} {Interlocked.Read(ref _cacheMisses)}\n");

        sb.Append("# HELP analyze_errors_total Total number of rejected or failed T-SQL analysis requests.\n");
        sb.Append("# TYPE analyze_errors_total counter\n");
        var errorEntries = _analyzeErrors.ToArray();
        Array.Sort(errorEntries, static (left, right) => StringComparer.Ordinal.Compare(left.Key, right.Key));
        for (var i = 0; i < errorEntries.Length; i++)
        {
            var entry = errorEntries[i];
            sb.Append(
                CultureInfo.InvariantCulture,
                $"analyze_errors_total{{reason=\"{entry.Key}\"}} {entry.Value}\n");
        }

        return sb.ToString();
    }

    internal static string NormalizeCompatibilityLevel(int compatibilityLevel) => compatibilityLevel switch
    {
        100 => "100",
        110 => "110",
        120 => "120",
        130 => "130",
        140 => "140",
        150 => "150",
        160 => "160",
        170 => "170",
        180 => "180",
        _ => "unsupported"
    };

    internal static string NormalizeErrorReason(string? reason) => reason switch
    {
        "empty_sql" => "empty_sql",
        "payload_too_large" => "payload_too_large",
        "unsupported_compatibility_level" => "unsupported_compatibility_level",
        "timeout" => "timeout",
        "client_cancelled" => "client_cancelled",
        "internal_error" => "internal_error",
        _ => "other"
    };
}
