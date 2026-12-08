import * as Keychain from 'react-native-keychain';
import {SearchProviderStore} from '../SearchProviderStore';
import {searxngAuthFor} from '../../services/search/providers/searxng';

describe('SearXNG configuration', () => {
  it('requires an endpoint and consent, saves authentication in Keychain and normalizes hydration', async () => {
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValue(false);
    const store = new SearchProviderStore();
    await new Promise(resolve => setImmediate(resolve));
    store.setActiveProvider('searxng');
    store.setConsent(true);
    expect(store.canSearch).toBe(false);
    await store.setSearxngConfig(
      {baseUrl: 'http://voyager:8080/meta/', readerUrl: ''},
      'Bearer secret',
    );
    expect(store.canSearch).toBe(true);
    expect(store.searxngConfig).toEqual({
      baseUrl: 'http://voyager:8080/meta',
      readerUrl: '',
    });
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'searxng',
      expect.any(String),
      {service: 'search_provider_service_searxng'},
    );
    expect(
      searxngAuthFor(store.searxngConfig.baseUrl, store.getKey('searxng')),
    ).toBe('Bearer secret');
    expect(JSON.stringify(store.searxngConfig)).not.toContain('secret');
    store.searxngConfig = {baseUrl: 'ftp://bad', readerUrl: ''};
    store.normalizeHydratedPrefs();
    expect(store.activeProviderId).toBe('searxng');
    expect(store.canSearch).toBe(false);
  });
});
