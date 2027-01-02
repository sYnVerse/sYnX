import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Check, Cpu, Image as ImageIcon, X } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import {
  extractTasksFromImage,
  getOnDeviceAiErrorMessage,
  type AiListOption,
  type ScannedTaskCandidate,
} from '../../services/onDeviceAi';
import { MIN_TOUCH_TARGET, spacing, typography } from '../../theme/theme';

export interface ScanPhotoToTasksModalProps {
  visible: boolean;
  lists: readonly AiListOption[];
  onClose: () => void;
  onSaveTasks: (tasks: ScannedTaskCandidate[]) => Promise<void> | void;
}

interface CandidateRowProps {
  task: ScannedTaskCandidate;
  checked: boolean;
  onToggle: () => void;
}

const ScannedCandidateRow: React.FC<CandidateRowProps> = ({ task, checked, onToggle }) => {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      style={[
        styles.candidateRow,
        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
      ]}
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
    >
      <View
        style={[
          styles.checkbox,
          {
            borderColor: checked ? theme.accent : theme.inputBorder,
            backgroundColor: checked ? theme.accent : 'transparent',
          },
        ]}
      >
        {checked ? <Check size={12} color="#FFFFFF" /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.candidateTitle, { color: theme.textPrimary }]}>{task.title}</Text>
        {task.notes ? (
          <Text style={[styles.candidateMeta, { color: theme.textMuted }]}>{task.notes}</Text>
        ) : null}
        {task.suggestedListName ? (
          <Text style={[styles.candidateMeta, { color: theme.accent }]}>
            Suggested list: {task.suggestedListName}
          </Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );
};

export const ScanPhotoToTasksModal: React.FC<ScanPhotoToTasksModalProps> = ({
  visible,
  lists,
  onClose,
  onSaveTasks,
}) => {
  const { theme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ScannedTaskCandidate[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());

  const resetAndClose = () => {
    setCandidates([]);
    setSelected(new Set());
    setErrorMsg(null);
    setBusy(false);
    setSaving(false);
    onClose();
  };

  const scanLocalUri = async (uri: string) => {
    setErrorMsg(null);
    setBusy(true);
    const result = await extractTasksFromImage(uri, lists);
    setBusy(false);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    setCandidates(result.value);
    setSelected(new Set(result.value.map((_, idx) => idx)));
  };

  const launchImageSource = async (source: 'camera' | 'library') => {
    if (busy) return;
    setErrorMsg(null);
    const isCamera = source === 'camera';
    try {
      const permission = isCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setErrorMsg(
          isCamera
            ? 'Camera permission is required to scan notes.'
            : 'Photo library permission is required to scan notes.',
        );
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8 };
      const picked = isCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      await scanLocalUri(picked.assets[0].uri);
    } catch {
      setErrorMsg(isCamera ? 'Could not open camera.' : 'Could not open photo library.');
    }
  };

  const pickFromLibrary = () => launchImageSource('library');
  const captureWithCamera = () => launchImageSource('camera');

  const handleSave = async () => {
    const chosen = candidates.filter((_, idx) => selected.has(idx));
    if (chosen.length === 0 || saving) return;
    setSaving(true);
    try {
      await onSaveTasks(chosen);
      resetAndClose();
    } catch {
      setSaving(false);
      setErrorMsg('Could not save scanned tasks. Please try again.');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={resetAndClose}>
      <View style={styles.backdrop}>
        <View
          style={[styles.sheet, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
          testID="scan-photo-tasks-modal"
        >
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Cpu size={16} color={theme.accent} />
              <Text style={[styles.title, { color: theme.textPrimary }]}>Scan photo to tasks</Text>
            </View>
            <TouchableOpacity
              onPress={resetAndClose}
              accessibilityRole="button"
              accessibilityLabel="Close scanner"
              style={styles.closeBtn}
            >
              <X size={20} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
            Processed 100% locally on your device. Images are never uploaded.
          </Text>

          <View style={styles.sourceRow}>
            <TouchableOpacity
              testID="scan-photo-camera-btn"
              style={[
                styles.sourceBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => void captureWithCamera()}
              disabled={busy || saving}
              accessibilityRole="button"
            >
              <Camera size={16} color={theme.accent} />
              <Text style={[styles.sourceBtnText, { color: theme.textPrimary }]}>Take photo</Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="scan-photo-library-btn"
              style={[
                styles.sourceBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => void pickFromLibrary()}
              disabled={busy || saving}
              accessibilityRole="button"
            >
              <ImageIcon size={16} color={theme.accent} />
              <Text style={[styles.sourceBtnText, { color: theme.textPrimary }]}>Choose photo</Text>
            </TouchableOpacity>
          </View>

          {busy ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                Extracting tasks on-device…
              </Text>
            </View>
          ) : null}

          {errorMsg ? (
            <Text style={[styles.errorText, { color: '#F59E0B' }]} testID="scan-photo-error">
              {errorMsg}
            </Text>
          ) : null}

          {candidates.length > 0 ? (
            <>
              <ScrollView style={styles.list}>
                {candidates.map((task, idx) => (
                  <ScannedCandidateRow
                    key={`${task.title}-${idx}`}
                    task={task}
                    checked={selected.has(idx)}
                    onToggle={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(idx)) next.delete(idx);
                        else next.add(idx);
                        return next;
                      })
                    }
                  />
                ))}
              </ScrollView>

              <TouchableOpacity
                testID="scan-photo-save-btn"
                style={[styles.saveBtn, { backgroundColor: theme.accent }]}
                onPress={() => void handleSave()}
                disabled={saving || selected.size === 0}
                accessibilityRole="button"
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveBtnText}>Add selected tasks</Text>
                )}
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: spacing.md,
    maxHeight: '80%',
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: typography.lg,
    fontWeight: '700',
  },
  closeBtn: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    fontSize: typography.xs,
    lineHeight: 16,
  },
  sourceRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sourceBtn: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  sourceBtnText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: typography.xs,
  },
  list: {
    maxHeight: 280,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  candidateTitle: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  candidateMeta: {
    fontSize: typography.xs,
    marginTop: 2,
  },
  saveBtn: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: typography.sm,
    fontWeight: '700',
  },
});
