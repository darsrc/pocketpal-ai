import React from 'react';
import {AppState, Platform} from 'react-native';
import DeviceInfo from 'react-native-device-info';

import {act, fireEvent, render} from '../../../../jest/test-utils';
import NativeHardwareInfo from '../../../specs/NativeHardwareInfo';
import {modelStore} from '../../../store';
import {DashboardScreen} from '../DashboardScreen';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({navigate: jest.fn()}),
  useFocusEffect: (effect: React.EffectCallback) => {
    const {useEffect} = require('react');
    useEffect(effect, [effect]);
  },
}));

jest.mock('../../SettingsScreen/LocalApiServerCard', () => ({
  LocalApiServerCard: () => null,
}));

it('shows measured memory, thermal state and throughput, and unloads the local model', async () => {
  const os = Platform.OS;
  const appState = AppState.currentState;
  const sampler = NativeHardwareInfo.getProcessMemory;
  const context = modelStore.context;
  const timings = modelStore.lastLocalTimings;
  Platform.OS = 'ios';
  AppState.currentState = 'active';
  jest.mocked(DeviceInfo.getPowerState).mockResolvedValueOnce({
    batteryLevel: 0.74,
    batteryState: 'charging',
    lowPowerMode: true,
  });
  NativeHardwareInfo.getProcessMemory = jest.fn().mockResolvedValue({
    footprintBytes: 1e9,
    headroomBytes: 2e9,
    residentBytes: 3e9,
    thermalState: 2,
  });
  modelStore.context = {} as NonNullable<typeof context>;
  modelStore.lastLocalTimings = {
    prompt_per_second: 128,
    predicted_per_second: 17.5,
  };
  const release = jest
    .spyOn(modelStore, 'manualReleaseContext')
    .mockResolvedValue(undefined);

  try {
    const {findByText, getByText} = render(<DashboardScreen />);

    expect(await findByText('Serious')).toBeTruthy();
    expect(getByText('1 GB')).toBeTruthy();
    expect(getByText('2 GB')).toBeTruthy();
    expect(getByText('17.5 tok/s')).toBeTruthy();
    expect(await findByText('74% · Charging')).toBeTruthy();
    expect(getByText('Low Power Mode')).toBeTruthy();
    expect(getByText('On')).toBeTruthy();
    expect(getByText('Free storage')).toBeTruthy();
    await act(async () => fireEvent.press(getByText('Unload model')));
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    release.mockRestore();
    modelStore.context = context;
    modelStore.lastLocalTimings = timings;
    NativeHardwareInfo.getProcessMemory = sampler;
    AppState.currentState = appState;
    Platform.OS = os;
  }
});
