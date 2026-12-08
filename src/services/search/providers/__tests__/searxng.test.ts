import {
  SearxngProvider,
  normalizeSearxngConfig,
  normalizeSearxngUrl,
  encodeSearxngAuth,
  searxngAuthFor,
} from '../searxng';

const config = {baseUrl: 'http://192.168.1.10:8080/meta/', readerUrl: ''};
const response = (body: unknown) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
});

describe('SearXNG', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  it.each([
    'http://voyager:8080',
    'http://192.168.1.10:8080/meta',
    'https://search.example.com/meta',
    'http://[::1]:8080/meta',
  ])('accepts %s', url => {
    expect(normalizeSearxngUrl(url)).toBe(url);
  });

  it.each([
    '',
    'ftp://host',
    'https://u:p@host',
    'https://host?q=x',
    'https://host#x',
  ])('rejects %s', url => {
    expect(() => normalizeSearxngUrl(url)).toThrow();
  });

  it('preserves base paths and validates the optional reader', () => {
    expect(normalizeSearxngConfig(config)).toEqual({
      baseUrl: 'http://192.168.1.10:8080/meta',
      readerUrl: '',
    });
    expect(() =>
      normalizeSearxngConfig({...config, readerUrl: 'ftp://host'}),
    ).toThrow();
  });

  it('queries only the configured JSON endpoint, encodes queries and limits mapped hits', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      response({
        results: [
          null,
          {url: 'file:///secret'},
          {
            url: 'https://example.com/a',
            title: '<b>A</b>',
            content: 'A &amp; B',
          },
          {url: 'https://example.com/b', title: 'B'},
        ],
      }),
    );
    const provider = new SearxngProvider(() => config);
    expect(await provider.search('c++ & AI', {maxResults: 1})).toEqual([
      {url: 'https://example.com/a', title: 'A', snippet: 'A & B'},
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      'http://192.168.1.10:8080/meta/search?q=c%2B%2B%20%26%20AI&format=json',
      expect.objectContaining({
        headers: {Accept: 'application/json'},
        credentials: 'omit',
      }),
    );
  });

  it('scopes optional authentication to the configured server, not page requests', async () => {
    const auth = encodeSearxngAuth(config.baseUrl, 'Bearer example');
    expect(searxngAuthFor('https://other.example', auth)).toBe('');
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(response({results: []}))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          '<html><script>hidden()</script><p>Page &amp; text</p></html>',
      });
    const provider = new SearxngProvider(
      () => config,
      () => auth,
    );
    await provider.testConnection();
    expect(
      (global.fetch as jest.Mock).mock.calls[0][1].headers.Authorization,
    ).toBe('Bearer example');
    expect(await provider.read('https://example.com/a')).toEqual({
      url: 'https://example.com/a',
      text: 'Page & text',
    });
    expect(
      (global.fetch as jest.Mock).mock.calls[1][1].headers.Authorization,
    ).toBeUndefined();
    expect((global.fetch as jest.Mock).mock.calls[1][0]).toBe(
      'https://example.com/a',
    );
  });

  it('uses only the explicitly configured reader and does not fall back on failure', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ok: false, status: 502});
    const provider = new SearxngProvider(() => ({
      ...config,
      readerUrl: 'http://reader:9000/read',
    }));
    await expect(provider.read('https://example.com/a?x=1')).rejects.toThrow(
      '502',
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe(
      'http://reader:9000/read?url=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1',
    );
  });

  it('does not fall back when search fails or JSON is invalid', async () => {
    const provider = new SearxngProvider(() => config);
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({ok: false, status: 403})
      .mockResolvedValueOnce(response({}));
    await expect(provider.testConnection()).rejects.toThrow('403');
    await expect(provider.testConnection()).rejects.toThrow(
      'Invalid SearXNG JSON',
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('fails without any network request for missing configuration or cancellation', async () => {
    await expect(
      new SearxngProvider(() => ({
        baseUrl: '',
        readerUrl: '',
      })).testConnection(),
    ).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(
      new SearxngProvider(() => config).testConnection(controller.signal),
    ).rejects.toThrow('cancelled');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
