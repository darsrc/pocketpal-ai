import React, {useCallback, useContext, useState} from 'react';
import {
  Alert,
  AppState,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {DrawerNavigationProp} from '@react-navigation/drawer';
import DeviceInfo from 'react-native-device-info';
import {observer} from 'mobx-react-lite';
import {Button, Card, ProgressBar, Text} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {t} from '../../locales';
import NativeHardwareInfo, {type Spec} from '../../specs/NativeHardwareInfo';
import {modelStore} from '../../store';
import {formatBytes, L10nContext} from '../../utils';
import {ROUTES} from '../../utils/navigationConstants';
import type {RootDrawerParamList} from '../../utils/types';
import {LocalApiServerCard} from '../SettingsScreen/LocalApiServerCard';

type ProcessSample = Awaited<ReturnType<NonNullable<Spec['getProcessMemory']>>>;
type PowerSample = Awaited<ReturnType<typeof DeviceInfo.getPowerState>>;

export const DashboardScreen = observer(() => {
  const navigation = useNavigation<DrawerNavigationProp<RootDrawerParamList>>();
  const {dashboard: copy} = useContext(L10nContext);
  const theme = useTheme();
  const [metrics, setMetrics] = useState<ProcessSample>();
  const [fallbackMemory, setFallbackMemory] = useState<number>();
  const [generationBusy, setGenerationBusy] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [power, setPower] = useState<PowerSample>({});
  const [freeStorage, setFreeStorage] = useState<number>();
  const [totalRam, setTotalRam] = useState<number>();

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      const sample = async () => {
        if (AppState.currentState === 'active') {
          const busy = modelStore.isGenerationBusy;
          try {
            if (Platform.OS === 'ios' && NativeHardwareInfo.getProcessMemory) {
              const value = await NativeHardwareInfo.getProcessMemory();
              if (active) {
                setMetrics(value);
              }
            } else {
              const value = await DeviceInfo.getUsedMemory();
              if (active) {
                setFallbackMemory(
                  Number.isFinite(value) && value >= 0 ? value : undefined,
                );
              }
            }
          } catch {
            if (active) {
              setMetrics(undefined);
              setFallbackMemory(undefined);
            }
          }
          if (active) {
            setGenerationBusy(busy);
          }
        }
        if (active) {
          timer = setTimeout(sample, 2000);
        }
      };
      sample();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      const sampleDevice = async () => {
        if (AppState.currentState === 'active') {
          const [nextPower, nextStorage] = await Promise.allSettled([
            DeviceInfo.getPowerState(),
            DeviceInfo.getFreeDiskStorage(),
          ]);
          if (active) {
            setPower(nextPower.status === 'fulfilled' ? nextPower.value : {});
            setFreeStorage(
              nextStorage.status === 'fulfilled'
                ? nextStorage.value
                : undefined,
            );
          }
        }
        if (active) {
          timer = setTimeout(sampleDevice, 10000);
        }
      };

      Promise.resolve(DeviceInfo.getTotalMemory())
        .then(value => {
          if (active) {
            setTotalRam(value);
          }
        })
        .catch(() => {});
      sampleDevice();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, []),
  );

  const settings = modelStore.activeContextSettings;
  const timings = modelStore.lastLocalTimings;
  const isLoaded = Boolean(modelStore.context);
  const model = modelStore.loadingModel ?? modelStore.activeModel;
  const thermal = [
    copy.thermal.nominal,
    copy.thermal.fair,
    copy.thermal.serious,
    copy.thermal.critical,
  ][metrics?.thermalState ?? -1];
  const footprint = metrics?.footprintBytes ?? 0;
  const processBudget = footprint + (metrics?.headroomBytes ?? 0);
  const bytes = (value?: number | null) =>
    value == null || !Number.isFinite(value) || value < 0
      ? copy.unavailable
      : formatBytes(value);
  const rate = (value?: number) =>
    value === undefined
      ? copy.unavailable
      : t(copy.tokenRate, {rate: value.toFixed(1)});

  const batteryState = power.batteryState
    ? (copy.batteryStates[power.batteryState] ?? copy.unavailable)
    : copy.unavailable;
  const batteryLevel = power.batteryLevel;
  const batteryPercentage =
    batteryLevel !== undefined && batteryLevel >= 0 && batteryLevel <= 1
      ? t(copy.batteryPercentage, {
          percentage: String(Math.round(batteryLevel * 100)),
        })
      : copy.unavailable;
  const lowPower =
    typeof power.lowPowerMode === 'boolean'
      ? power.lowPowerMode
        ? copy.lowPowerOn
        : copy.lowPowerOff
      : copy.unavailable;

  const releaseModel = async () => {
    setReleasing(true);
    try {
      await modelStore.manualReleaseContext();
    } catch {
      Alert.alert(copy.releaseFailed);
    } finally {
      setReleasing(false);
    }
  };

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.background}}
      contentContainerStyle={styles.content}>
      <Card mode="outlined">
        <Card.Title title={copy.model} />
        <Card.Content style={styles.section}>
          <Text variant="titleLarge">{model?.name ?? copy.noModel}</Text>
          <Text variant="bodyMedium">
            {releasing
              ? copy.unloading
              : modelStore.isContextLoading
                ? copy.loading
                : isLoaded
                  ? copy.loaded
                  : model
                    ? copy.noLocalContext
                    : copy.chooseModel}
          </Text>
          {settings && isLoaded && (
            <Text variant="bodySmall">
              {t(copy.contextDetails, {
                tokens: settings.n_ctx.toLocaleString(),
                key: settings.cache_type_k,
                value: settings.cache_type_v,
              })}
            </Text>
          )}
        </Card.Content>
        <Card.Actions style={styles.actions}>
          <Button onPress={() => navigation.navigate(ROUTES.MODELS)}>
            {copy.browseModels}
          </Button>
          {generationBusy && (
            <Button onPress={modelStore.abortActiveGeneration}>
              {copy.stopGeneration}
            </Button>
          )}
          {isLoaded && (
            <Button
              mode="contained-tonal"
              icon="eject-outline"
              loading={releasing}
              disabled={
                releasing || modelStore.isContextLoading || generationBusy
              }
              onPress={releaseModel}>
              {copy.unloadModel}
            </Button>
          )}
        </Card.Actions>
      </Card>

      <Card mode="outlined">
        <Card.Title title={copy.memory} />
        <Card.Content style={styles.section}>
          {metrics && processBudget > 0 && (
            <ProgressBar
              accessibilityLabel={copy.footprint}
              progress={Math.min(1, footprint / processBudget)}
            />
          )}
          {(
            [
              [
                metrics
                  ? copy.footprint
                  : Platform.OS === 'ios'
                    ? copy.resident
                    : copy.memoryUsed,
                bytes(metrics?.footprintBytes ?? fallbackMemory),
              ],
              ...(metrics
                ? [
                    [copy.headroom, bytes(metrics.headroomBytes)],
                    [copy.resident, bytes(metrics.residentBytes)],
                    [copy.peak, bytes(metrics.peakFootprintBytes)],
                    [copy.metal, bytes(metrics.metalAllocatedBytes)],
                  ]
                : []),
              [copy.modelEstimate, bytes(modelStore.loadedModelBytes)],
            ] as const
          ).map(([label, value]) => (
            <View key={label} style={styles.metric}>
              <Text variant="bodyMedium">{label}</Text>
              <Text variant="titleSmall" style={styles.value}>
                {value}
              </Text>
            </View>
          ))}
          <Text variant="bodySmall">{copy.memoryHelp}</Text>
        </Card.Content>
      </Card>

      <Card mode="outlined">
        <Card.Title title={copy.performance} />
        <Card.Content style={styles.section}>
          {(
            [
              [copy.thermalState, thermal ?? copy.unavailable],
              [copy.promptSpeed, rate(timings?.prompt_per_second)],
              [copy.generationSpeed, rate(timings?.predicted_per_second)],
            ] as const
          ).map(([label, value]) => (
            <View key={label} style={styles.metric}>
              <Text variant="bodyMedium">{label}</Text>
              <Text variant="titleSmall" style={styles.value}>
                {value}
              </Text>
            </View>
          ))}
        </Card.Content>
      </Card>

      <Card mode="outlined">
        <Card.Title title={copy.device} />
        <Card.Content style={styles.section}>
          <Text variant="bodyMedium">
            {DeviceInfo.getModel()} ·{' '}
            {Platform.OS === 'ios' ? 'iOS' : 'Android'}{' '}
            {DeviceInfo.getSystemVersion()}
          </Text>
          {(
            [
              [
                copy.battery,
                t(copy.batteryDetails, {
                  level: batteryPercentage,
                  state: batteryState,
                }),
              ],
              [copy.lowPower, lowPower],
              [copy.physicalMemory, bytes(totalRam)],
              [copy.freeStorage, bytes(freeStorage)],
              [
                copy.appBuild,
                `${DeviceInfo.getVersion()} (${DeviceInfo.getBuildNumber()})`,
              ],
            ] as const
          ).map(([label, value]) => (
            <View key={label} style={styles.metric}>
              <Text variant="bodyMedium">{label}</Text>
              <Text variant="titleSmall" style={styles.value}>
                {value}
              </Text>
            </View>
          ))}
        </Card.Content>
      </Card>

      <LocalApiServerCard />
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  content: {
    padding: 16,
    gap: 16,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  section: {gap: 10},
  actions: {flexWrap: 'wrap'},
  metric: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 12,
  },
  value: {fontVariant: ['tabular-nums']},
});
