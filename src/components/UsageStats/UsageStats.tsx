import {
  Platform,
  View,
  TouchableWithoutFeedback,
  Text,
  useWindowDimensions,
} from 'react-native';
import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useContext,
} from 'react';

import {observer} from 'mobx-react-lite';
import {Portal} from 'react-native-paper';
import DeviceInfo from 'react-native-device-info';
import {Svg, Path, Rect, Line} from 'react-native-svg';

import {Surface} from '../ui';
import {useTheme} from '../../hooks';
import {L10nContext} from '../../utils';
import NativeHardwareInfo from '../../specs/NativeHardwareInfo';
import {modelStore} from '../../store';

import {createStyles} from './styles';

interface MemoryStats {
  totalMemory: number;
  usedMemory: number;
  percentage: number;
  residentBytes?: number;
  headroomBytes?: number;
}

interface UsageStatsProps {
  width?: number;
  height?: number;
}

const UsageStatsView: React.FC<UsageStatsProps> = ({
  width = 40,
  height = 20,
}) => {
  const [memoryHistory, setMemoryHistory] = useState<number[]>([]);
  const [showTooltip, setShowTooltip] = useState(false);
  const [memoryStats, setMemoryStats] = useState<MemoryStats>({
    totalMemory: 0,
    usedMemory: 0,
    percentage: 0,
  });
  const estimatedModelBytes = modelStore.loadedModelBytes;
  const {width: windowWidth} = useWindowDimensions();
  const theme = useTheme();
  const l10n = useContext(L10nContext);

  const styles = useMemo(() => createStyles(theme), [theme]);

  const fetchMemoryStats = useCallback(async () => {
    try {
      if (Platform.OS === 'ios' && NativeHardwareInfo.getProcessMemory) {
        const {footprintBytes, headroomBytes, residentBytes} =
          await NativeHardwareInfo.getProcessMemory();
        const total = footprintBytes + headroomBytes;
        const percentage = total > 0 ? (footprintBytes / total) * 100 : 0;
        setMemoryStats({
          totalMemory: total,
          usedMemory: footprintBytes,
          residentBytes,
          headroomBytes,
          percentage,
        });
        setMemoryHistory(prev => [...prev.slice(-9), percentage]);
        return;
      }
      const total = await DeviceInfo.getTotalMemory();
      const used = await DeviceInfo.getUsedMemory();
      const percentage = (used / total) * 100;
      setMemoryStats({totalMemory: total, usedMemory: used, percentage});
      setMemoryHistory(prev => [...prev.slice(-9), percentage]);
    } catch (error) {
      console.error('Failed to fetch memory stats:', error);
    }
  }, []);

  useEffect(() => {
    fetchMemoryStats();
    const intervalId = setInterval(fetchMemoryStats, 3000);
    return () => clearInterval(intervalId);
  }, [fetchMemoryStats]);

  const generatePath = useCallback(() => {
    if (memoryHistory.length < 2) {
      return '';
    }

    const points = memoryHistory.map((value, index) => {
      const x = (index / (memoryHistory.length - 1)) * width;
      const y = height - (value / 100) * height;
      return `${x},${y}`;
    });

    return `M${points.join(' L')}`;
  }, [memoryHistory, width, height]);

  const formatBytes = useCallback(
    (bytes: number) => {
      if (bytes === 0) {
        return '0 Bytes';
      }
      const k = 1000;
      const sizes = l10n.components.usageStats.byteSizes;
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    },
    [l10n.components.usageStats.byteSizes],
  );

  const [menuPosition, setMenuPosition] = useState({x: 0, y: 0});

  const Tooltip = useCallback(
    () => (
      <Portal>
        <Surface
          testID="memory-usage-tooltip"
          style={[
            styles.tooltip,
            {
              top: menuPosition.y + height,
              left: Math.max(
                0,
                Math.min(menuPosition.x - 10, windowWidth - 188),
              ),
            },
          ]}>
          <Text style={styles.tooltipTitle}>
            {l10n.components.usageStats.tooltip.title}
          </Text>
          {memoryStats.headroomBytes !== undefined ? (
            <>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.footprint}
                {formatBytes(memoryStats.usedMemory)}
              </Text>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.headroom}
                {formatBytes(memoryStats.headroomBytes)}
              </Text>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.resident}
                {formatBytes(memoryStats.residentBytes ?? 0)}
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.used}
                {formatBytes(memoryStats.usedMemory)}
              </Text>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.total}
                {formatBytes(memoryStats.totalMemory)}
              </Text>
              <Text style={styles.tooltipText}>
                {l10n.components.usageStats.tooltip.usage}
                {memoryStats.percentage.toFixed(1)}%
              </Text>
            </>
          )}
          {estimatedModelBytes !== undefined && (
            <Text style={styles.tooltipText}>
              {l10n.components.usageStats.tooltip.modelEstimate}
              {formatBytes(estimatedModelBytes)}
            </Text>
          )}
        </Surface>
      </Portal>
    ),
    [
      memoryStats,
      estimatedModelBytes,
      formatBytes,
      styles,
      menuPosition,
      windowWidth,
      height,
      l10n.components.usageStats.tooltip,
    ],
  );

  const handlePress = useCallback(
    event => {
      event.target.measure(
        (
          x: number,
          y: number,
          w: number,
          h: number,
          pageX: number,
          pageY: number,
        ) => {
          setMenuPosition({x: pageX, y: pageY});
          setShowTooltip(!showTooltip);
        },
      );
    },
    [showTooltip],
  );

  return (
    <View style={styles.container}>
      <TouchableWithoutFeedback
        testID="memory-usage-touchable"
        onPress={handlePress}>
        <View style={{width, height}}>
          <Svg testID="memory-usage-svg" width={width} height={height}>
            <Rect
              x="0"
              y="0"
              width={width}
              height={height}
              fill={theme.colors.backdrop}
              opacity={0.2}
            />

            {[25, 50, 75].map(percent => (
              <Line
                key={percent}
                x1="0"
                y1={height * (1 - percent / 100)}
                x2={width}
                y2={height * (1 - percent / 100)}
                stroke={theme.colors.onSurface}
                strokeWidth="0.5"
                opacity={0.3}
              />
            ))}

            <Path
              d={generatePath()}
              fill="none"
              stroke={theme.colors.error}
              strokeWidth={1.5}
            />
          </Svg>
        </View>
      </TouchableWithoutFeedback>
      {showTooltip && <Tooltip />}
    </View>
  );
};
export const UsageStats = observer(UsageStatsView);
