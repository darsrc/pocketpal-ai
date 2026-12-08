import React, {useEffect, useState} from 'react';
import {View} from 'react-native';
import {Button, Text, TextInput} from 'react-native-paper';
import {observer} from 'mobx-react';
import {searchProviderStore as store} from '../../store';
import {
  SearxngProvider,
  normalizeSearxngConfig,
  encodeSearxngAuth,
  searxngAuthFor,
} from '../../services/search/providers/searxng';

/** The form tests draft settings without changing the active saved endpoint. */
export const SearxngSettings = observer(() => {
  const saved = store.searxngConfig;
  const storedAuth = store.getKey('searxng');
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [readerUrl, setReaderUrl] = useState(saved.readerUrl);
  const [auth, setAuth] = useState(searxngAuthFor(saved.baseUrl, storedAuth));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    setBaseUrl(saved.baseUrl);
    setReaderUrl(saved.readerUrl);
    setAuth(searxngAuthFor(saved.baseUrl, storedAuth));
  }, [saved.baseUrl, saved.readerUrl, storedAuth]);

  const perform = async (test: boolean) => {
    setBusy(true);
    setMessage('');
    try {
      const config = normalizeSearxngConfig({baseUrl, readerUrl});
      if (test) {
        const secret = auth.trim()
          ? encodeSearxngAuth(config.baseUrl, auth)
          : '';
        await new SearxngProvider(
          () => config,
          () => secret,
        ).testConnection();
        setMessage('Connection successful. JSON search is available.');
      } else {
        await store.setSearxngConfig(config, auth);
        setMessage('SearXNG settings saved.');
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'SearXNG request failed',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{gap: 8}}>
      <Text>
        Self-hosted search. Queries go to your configured server only.
      </Text>
      <TextInput
        testID="searxng-base-url"
        label="SearXNG server address"
        placeholder="http://searxng.local:8080/search-prefix"
        value={baseUrl}
        onChangeText={value => {
          setBaseUrl(value);
          setAuth('');
          setMessage('');
        }}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        disabled={busy}
      />
      <TextInput
        testID="searxng-auth"
        label="Authorization (optional Basic or Bearer)"
        value={auth}
        onChangeText={setAuth}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        disabled={busy}
      />
      <TextInput
        testID="searxng-reader-url"
        label="Self-hosted reader endpoint (optional)"
        value={readerUrl}
        onChangeText={setReaderUrl}
        placeholder="http://reader.local:8080/read"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        disabled={busy}
      />
      <Text>
        Blank reader: fetch pages directly. A configured reader receives GET
        requests with an encoded url parameter. No hosted fallback. HTTP is
        unencrypted; use HTTPS for credentials.
      </Text>
      <Button
        mode="outlined"
        testID="searxng-test"
        disabled={busy || !store.hasConsentedToSearch}
        onPress={() => perform(true)}>
        Test connection
      </Button>
      <Button
        mode="contained"
        testID="searxng-save"
        disabled={busy}
        onPress={() => perform(false)}>
        Save SearXNG settings
      </Button>
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    </View>
  );
});
