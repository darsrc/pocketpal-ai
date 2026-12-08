import {makeAutoObservable} from 'mobx';

import {SEARCH_PROVIDERS} from '../../src/store/SearchProviderStore';
import type {SearchProviderId} from '../../src/services/search/types';

class MockSearchProviderStore {
  activeProviderId: SearchProviderId = 'brave';
  resultCount = 5;
  hasConsentedToSearch = false;
  searxngConfig = {baseUrl: '', readerUrl: ''};

  async setSearxngConfig(
    config: {baseUrl: string; readerUrl: string},
    auth: string,
  ) {
    this.searxngConfig = config;
    await this.setKey('searxng', auth);
  }

  private keys: Partial<Record<SearchProviderId, string>> = {};

  setActiveProvider: jest.Mock;
  setResultCount: jest.Mock;
  setConsent: jest.Mock;
  setKey: jest.Mock;
  clearKey: jest.Mock;

  constructor() {
    makeAutoObservable(this, {
      setActiveProvider: false,
      setResultCount: false,
      setConsent: false,
      setKey: false,
      clearKey: false,
    });

    this.setActiveProvider = jest.fn((id: SearchProviderId) => {
      this.activeProviderId = id;
    });
    this.setResultCount = jest.fn((count: number) => {
      this.resultCount = count;
    });
    this.setConsent = jest.fn((consented: boolean) => {
      this.hasConsentedToSearch = consented;
    });
    this.setKey = jest.fn(async (id: SearchProviderId, key: string) => {
      this.keys[id] = key;
      return true;
    });
    this.clearKey = jest.fn(async (id: SearchProviderId) => {
      delete this.keys[id];
      return true;
    });
  }

  get providers() {
    return SEARCH_PROVIDERS;
  }

  getKey(id: SearchProviderId): string {
    return this.keys[id] ?? '';
  }

  hasKey(id: SearchProviderId): boolean {
    return (this.keys[id] ?? '').trim().length > 0;
  }

  isKeyOptional(id: SearchProviderId): boolean {
    return SEARCH_PROVIDERS.find(p => p.id === id)?.requiresKey === false;
  }

  get isProviderConfigured(): boolean {
    if (this.activeProviderId === 'searxng') {
      return !!this.searxngConfig.baseUrl;
    }
    return (
      this.isKeyOptional(this.activeProviderId) ||
      this.hasKey(this.activeProviderId)
    );
  }

  get canSearch(): boolean {
    return this.hasConsentedToSearch && this.isProviderConfigured;
  }
}

export const mockSearchProviderStore = new MockSearchProviderStore();
