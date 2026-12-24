namespace SqlAnalyzer;

internal sealed class AnalysisConcurrencyLimiter : IDisposable
{
    private readonly SemaphoreSlim _semaphore;

    public AnalysisConcurrencyLimiter(ParserOptions options)
    {
        _semaphore = new SemaphoreSlim(options.MaxConcurrentAnalyses, options.MaxConcurrentAnalyses);
    }

    public Task WaitAsync(CancellationToken cancellationToken) => _semaphore.WaitAsync(cancellationToken);

    public void Release() => _semaphore.Release();

    public void Dispose() => _semaphore.Dispose();
}
