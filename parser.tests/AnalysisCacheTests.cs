using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using SqlAnalyzer;
using Xunit;

namespace SqlAnalyzerTests;

public class AnalysisCacheTests
{
    private static AnalyzeResponse SampleResponse(string sql = "SELECT 1;")
    {
        var service = new AnalysisService();
        return service.Analyze(sql, 150);
    }

    [Fact]
    public void ComputeKeyIsStableAndSensitiveToSqlAndCompatibilityLevel()
    {
        var first = AnalysisCache.ComputeKey("SELECT 1;", 150);
        var second = AnalysisCache.ComputeKey("SELECT 1;", 150);
        var otherLevel = AnalysisCache.ComputeKey("SELECT 1;", 120);
        var otherSql = AnalysisCache.ComputeKey("SELECT 2;", 150);

        Assert.Equal(first, second);
        Assert.NotEqual(first, otherLevel);
        Assert.NotEqual(first, otherSql);
        Assert.DoesNotContain("SELECT 1", first, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null, 64)]
    [InlineData("", 64)]
    [InlineData("0", 0)]
    [InlineData("128", 128)]
    [InlineData("512", 512)]
    public void ResolveMaxEntriesParsesValidConfiguration(string? raw, int expected)
    {
        Assert.Equal(expected, AnalysisCache.ResolveMaxEntries(raw));
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("-1")]
    [InlineData("513")]
    public void ResolveMaxEntriesRejectsInvalidConfiguration(string raw)
    {
        Assert.Throws<InvalidOperationException>(() => AnalysisCache.ResolveMaxEntries(raw));
    }

    [Fact]
    public void DisabledCacheNeverStoresEntries()
    {
        var cache = new AnalysisCache(0);
        var key = AnalysisCache.ComputeKey("SELECT 1;", 150);

        cache.Set(key, SampleResponse());

        Assert.False(cache.Enabled);
        Assert.False(cache.TryGet(key, out _));
    }

    [Fact]
    public void CacheEvictsLeastRecentlyUsedEntryAndRefreshesRecentOnes()
    {
        var cache = new AnalysisCache(2);
        var response = SampleResponse();
        cache.Set("a", response);
        cache.Set("b", response);
        Assert.True(cache.TryGet("a", out _));

        cache.Set("c", response);

        Assert.True(cache.TryGet("a", out _));
        Assert.False(cache.TryGet("b", out _));
        Assert.True(cache.TryGet("c", out _));
    }

    [Fact]
    public void CacheUpdatesExistingEntriesWithoutGrowing()
    {
        var cache = new AnalysisCache(1);
        var first = SampleResponse("SELECT 1;");
        var second = SampleResponse("SELECT 2;");
        cache.Set("a", first);
        cache.Set("a", second);

        Assert.True(cache.TryGet("a", out var cached));
        Assert.Same(second, cached);
    }

    [Fact]
    public async Task AnalysisEndpointReturnsCachedResultWithoutTakingConcurrencySlot()
    {
        var service = new AnalysisService();
        var metrics = new ParserMetrics();
        var options = new ParserOptions(TimeSpan.FromMilliseconds(100)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var cache = new AnalysisCache(8);
        var logger = NullLogger<AnalysisService>.Instance;

        var firstCtx = new DefaultHttpContext();
        var first = await AnalysisEndpoints.Analyze(
            new AnalyzeRequest("SELECT 1 AS value;", 150),
            service,
            metrics,
            options,
            limiter,
            firstCtx,
            logger,
            CancellationToken.None,
            cache);
        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(first).StatusCode);

        await limiter.WaitAsync(CancellationToken.None);
        try
        {
            var secondCtx = new DefaultHttpContext();
            var second = await AnalysisEndpoints.Analyze(
                new AnalyzeRequest("SELECT 1 AS value;", 150),
                service,
                metrics,
                options,
                limiter,
                secondCtx,
                logger,
                CancellationToken.None,
                cache);
            Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(second).StatusCode);
        }
        finally
        {
            limiter.Release();
        }

        var rendered = metrics.RenderPrometheus();
        Assert.Contains("analyze_cache_lookups_total{result=\"hit\"} 1\n", rendered, StringComparison.Ordinal);
        Assert.Contains("analyze_cache_lookups_total{result=\"miss\"} 1\n", rendered, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnalysisEndpointDoesNotCacheTimedOutRequests()
    {
        var service = new AnalysisService();
        var metrics = new ParserMetrics();
        var options = new ParserOptions(TimeSpan.FromMilliseconds(100)) { MaxConcurrentAnalyses = 1 };
        using var limiter = new AnalysisConcurrencyLimiter(options);
        var cache = new AnalysisCache(8);
        await limiter.WaitAsync(CancellationToken.None);
        try
        {
            var result = await AnalysisEndpoints.Analyze(
                new AnalyzeRequest("SELECT 1;", 150),
                service,
                metrics,
                options,
                limiter,
                new DefaultHttpContext(),
                NullLogger<AnalysisService>.Instance,
                CancellationToken.None,
                cache);

            Assert.Equal(StatusCodes.Status504GatewayTimeout, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        }
        finally
        {
            limiter.Release();
        }

        var key = AnalysisCache.ComputeKey("SELECT 1;", 150);
        Assert.False(cache.TryGet(key, out _));
    }
}
