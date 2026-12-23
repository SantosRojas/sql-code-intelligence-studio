using System.Net;

namespace SqlAnalyzer;

internal static class HealthCheckRunner
{
    public const int DefaultPort = 8081;
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(3);

    public static int ResolvePort(string? aspNetCoreUrls)
    {
        if (string.IsNullOrWhiteSpace(aspNetCoreUrls))
            return DefaultPort;

        var entries = aspNetCoreUrls.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        for (var i = 0; i < entries.Length; i++)
        {
            var normalized = NormalizeWildcardHost(entries[i]);
            if (Uri.TryCreate(normalized, UriKind.Absolute, out var uri) && uri.Port is > 0 and <= 65535)
                return uri.Port;
        }

        return DefaultPort;
    }

    public static async Task<int> RunAsync(
        string? aspNetCoreUrls = null,
        HttpMessageHandler? handler = null,
        CancellationToken cancellationToken = default)
    {
        var port = ResolvePort(aspNetCoreUrls ?? Environment.GetEnvironmentVariable("ASPNETCORE_URLS"));
        var uri = new Uri($"http://127.0.0.1:{port}/health");

        using var client = handler is null
            ? new HttpClient()
            : new HttpClient(handler, disposeHandler: false);
        client.Timeout = RequestTimeout;

        try
        {
            using var response = await client.GetAsync(uri, cancellationToken).ConfigureAwait(false);
            return response.StatusCode == HttpStatusCode.OK ? 0 : 1;
        }
        catch (HttpRequestException)
        {
            return 1;
        }
        catch (TaskCanceledException)
        {
            return 1;
        }
    }

    private static string NormalizeWildcardHost(string url) => url
        .Replace("://+:", "://127.0.0.1:", StringComparison.Ordinal)
        .Replace("://*:", "://127.0.0.1:", StringComparison.Ordinal)
        .Replace("://0.0.0.0:", "://127.0.0.1:", StringComparison.Ordinal)
        .Replace("://[::]:", "://127.0.0.1:", StringComparison.Ordinal);
}
