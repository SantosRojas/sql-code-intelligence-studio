using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace SqlAnalyzer;

/// <summary>
/// Bounded in-memory LRU cache for deterministic analysis results keyed by
/// compatibility level and SHA-256 of the SQL text (the SQL body is never retained).
/// </summary>
internal sealed class AnalysisCache
{
    public const int DefaultMaxEntries = 64;
    public const int MinMaxEntries = 0;
    public const int MaxAllowedEntries = 512;

    private sealed record Entry(string Key, AnalyzeResponse Response);

    private readonly int _maxEntries;
    private readonly Lock _lock = new();
    private readonly Dictionary<string, LinkedListNode<Entry>> _entries = new(StringComparer.Ordinal);
    private readonly LinkedList<Entry> _lru = new();

    public AnalysisCache(int maxEntries)
    {
        _maxEntries = Math.Clamp(maxEntries, MinMaxEntries, MaxAllowedEntries);
    }

    public bool Enabled => _maxEntries > 0;

    public static int ResolveMaxEntries(string? rawCount)
    {
        if (string.IsNullOrWhiteSpace(rawCount))
            return DefaultMaxEntries;

        if (!int.TryParse(rawCount.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var count))
            throw new InvalidOperationException($"PARSER_CACHE_MAX_ENTRIES '{rawCount}' is not an integer.");

        if (count < MinMaxEntries || count > MaxAllowedEntries)
            throw new InvalidOperationException(
                $"PARSER_CACHE_MAX_ENTRIES must be between {MinMaxEntries} and {MaxAllowedEntries}.");

        return count;
    }

    public static string ComputeKey(string sql, int compatibilityLevel)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(sql));
        return string.Create(
            CultureInfo.InvariantCulture,
            $"{compatibilityLevel}:{Convert.ToHexString(hash)}");
    }

    public bool TryGet(string key, out AnalyzeResponse response)
    {
        lock (_lock)
        {
            if (!_entries.TryGetValue(key, out var node))
            {
                response = null!;
                return false;
            }

            if (node != _lru.First)
            {
                _lru.Remove(node);
                _lru.AddFirst(node);
            }

            response = node.Value.Response;
            return true;
        }
    }

    public void Set(string key, AnalyzeResponse response)
    {
        if (!Enabled)
            return;

        lock (_lock)
        {
            if (_entries.TryGetValue(key, out var existing))
            {
                _lru.Remove(existing);
                if (existing.Value.Response != response)
                    existing.Value = new Entry(key, response);
                _lru.AddFirst(existing);
                _entries[key] = existing;
                return;
            }

            var node = _lru.AddFirst(new Entry(key, response));
            _entries[key] = node;
            while (_entries.Count > _maxEntries)
            {
                var oldest = _lru.Last;
                if (oldest is null)
                    break;
                _lru.RemoveLast();
                _entries.Remove(oldest.Value.Key);
            }
        }
    }
}
