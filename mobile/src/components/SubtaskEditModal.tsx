import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Platform,
  ActivityIndicator,
} from "react-native";
import * as Haptics from "expo-haptics";
import { X } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { useToast } from "../context/ToastContext";
import { getErrorMessage, triggerErrorHaptic } from "../utils/feedback";
import {
  KEEP_MINE_LABEL,
  SUBTASK_EDITABLE_TODO_FIELDS,
  USE_LATEST_LABEL,
  areAllConflictsResolved,
  computeDirtyTodoFields,
  getFieldDisplayLabel,
  resolveModalSaveBaseValues,
  type ConflictResolutionChoice,
  type EditableTodoField,
  type RecoveredTaskDraft,
  type TaskDraftValues,
  type TodoBaseFields,
} from "../shared";
import { parseSubtaskDurationMinutes } from "../shared/mobile-ux";
import { confirmDiscardIfNeeded } from "../utils/confirmDiscard";
import { MobileModal } from "./MobileModal";

export interface SubtaskEditMeta {
  dirtyFields: ("text" | "durationMinutes")[];
  payload: {
    text?: string;
    durationMinutes?: number | null;
    baseFields?: TodoBaseFields;
  };
  draftValues: TaskDraftValues;
  baseFields: TodoBaseFields;
  fromDraftSavedAt?: number;
}

export interface SubtaskEditModalProps {
  visible: boolean;
  subtask: {
    id: string;
    text: string;
    durationMinutes?: number | null;
  } | null;
  onClose: () => void;
  onSave: (
    payload: {
      id: string;
      text: string;
      durationMinutes: number | null;
    },
    editMeta?: SubtaskEditMeta
  ) => Promise<void> | void;
  recoveredDraft?: RecoveredTaskDraft | null;
  onDiscardDraft?: () => void;
}

export const SubtaskEditModal: React.FC<SubtaskEditModalProps> = ({
  visible,
  subtask,
  onClose,
  onSave,
  recoveredDraft,
  onDiscardDraft,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError } = useToast();
  const insets = useSafeAreaInsets();

  const activeDraft =
    visible &&
    subtask &&
    recoveredDraft &&
    recoveredDraft.kind === "subtaskModal" &&
    recoveredDraft.todoId === subtask.id
      ? recoveredDraft
      : null;

  const conflictFields: EditableTodoField[] = activeDraft?.isConflict
    ? activeDraft.conflictingFields.filter(
        (f) => f === "text" || f === "durationMinutes"
      )
    : [];

  const buildOpenValues = () => {
    const serverBase = {
      text: subtask?.text ?? "",
      durationMinutes: subtask?.durationMinutes ?? null,
    };
    const saveBase = resolveModalSaveBaseValues(
      serverBase,
      activeDraft,
      conflictFields
    );
    const nextText =
      activeDraft && activeDraft.dirtyFields.includes("text")
        ? (activeDraft.draftValues.text ?? serverBase.text)
        : serverBase.text;
    const nextDurationText =
      activeDraft && activeDraft.dirtyFields.includes("durationMinutes")
        ? activeDraft.draftValues.durationMinutes != null
          ? String(activeDraft.draftValues.durationMinutes)
          : ""
        : serverBase.durationMinutes != null
          ? String(serverBase.durationMinutes)
          : "";
    return {
      serverBase,
      saveBase,
      fromDraftSavedAt: activeDraft?.savedAt,
      nextText,
      nextDurationText,
    };
  };

  const [initialSetup] = useState(buildOpenValues);
  const [openBaseValues, setOpenBaseValues] = useState(initialSetup.serverBase);
  const [openSaveBaseValues, setOpenSaveBaseValues] = useState(initialSetup.saveBase);
  const [openDraftSavedAt, setOpenDraftSavedAt] = useState<number | undefined>(
    initialSetup.fromDraftSavedAt
  );
  const [text, setText] = useState(initialSetup.nextText);
  const [durationText, setDurationText] = useState(initialSetup.nextDurationText);
  const [conflictChoices, setConflictChoices] = useState<
    Partial<Record<EditableTodoField, ConflictResolutionChoice>>
  >({});
  const [saving, setSaving] = useState(false);

  const openKey = visible && subtask ? subtask.id : null;
  const [prevOpenKey, setPrevOpenKey] = useState<string | null>(openKey);
  if (openKey !== prevOpenKey) {
    setPrevOpenKey(openKey);
    if (visible && subtask) {
      const next = buildOpenValues();
      setOpenBaseValues(next.serverBase);
      setOpenSaveBaseValues(next.saveBase);
      setOpenDraftSavedAt(next.fromDraftSavedAt);
      setText(next.nextText);
      setDurationText(next.nextDurationText);
      setConflictChoices({});
      setSaving(false);
    }
  }

  const hasConflictUI = conflictFields.length > 0;
  const allConflictsResolved =
    !hasConflictUI || areAllConflictsResolved(conflictFields, conflictChoices);

  const triggerImpactHaptic = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const chooseConflictResolution = (
    field: "text" | "durationMinutes",
    choice: ConflictResolutionChoice
  ) => {
    triggerImpactHaptic();
    setConflictChoices((prev) => ({ ...prev, [field]: choice }));
    if (choice === "mine" && activeDraft) {
      if (field === "text" && activeDraft.draftValues.text !== undefined) {
        setText(activeDraft.draftValues.text);
      } else if (field === "durationMinutes") {
        setDurationText(
          activeDraft.draftValues.durationMinutes != null
            ? String(activeDraft.draftValues.durationMinutes)
            : ""
        );
      }
    } else if (choice === "latest") {
      if (field === "text") {
        setText(openBaseValues.text);
      } else if (field === "durationMinutes") {
        setDurationText(
          openBaseValues.durationMinutes != null
            ? String(openBaseValues.durationMinutes)
            : ""
        );
      }
    }
  };

  const renderConflictControls = (field: "text" | "durationMinutes") => {
    if (!conflictFields.includes(field) || !activeDraft) return null;
    const choice = conflictChoices[field];
    const fieldLabel = getFieldDisplayLabel(field);
    const draftLabel =
      field === "text"
        ? activeDraft.draftValues.text
          ? `"${activeDraft.draftValues.text}"`
          : "(empty)"
        : activeDraft.draftValues.durationMinutes != null
          ? `${activeDraft.draftValues.durationMinutes}m`
          : "None";
    const latestLabel =
      field === "text"
        ? openBaseValues.text
          ? `"${openBaseValues.text}"`
          : "(empty)"
        : openBaseValues.durationMinutes != null
          ? `${openBaseValues.durationMinutes}m`
          : "None";

    return (
      <View
        style={[
          styles.conflictBox,
          {
            backgroundColor: "rgba(245, 158, 11, 0.1)",
            borderColor: "rgba(245, 158, 11, 0.45)",
          },
        ]}
      >
        <View style={styles.conflictValuesCol}>
          <Text style={[styles.conflictValueText, { color: theme.textPrimary }]}>
            Mine: {draftLabel}
          </Text>
          <Text style={[styles.conflictValueText, { color: theme.textSecondary }]}>
            Latest: {latestLabel}
          </Text>
        </View>
        <View style={styles.conflictBtnsRow}>
          <TouchableOpacity
            testID={`conflict-keep-mine-${field}`}
            accessibilityRole="button"
            accessibilityLabel={`${KEEP_MINE_LABEL} for ${fieldLabel}`}
            accessibilityState={{ selected: choice === "mine" }}
            style={[
              styles.conflictChoiceBtn,
              { borderColor: "rgba(245, 158, 11, 0.6)", backgroundColor: theme.inputBg },
              choice === "mine" && { backgroundColor: "#F59E0B", borderColor: "#F59E0B" },
            ]}
            onPress={() => chooseConflictResolution(field, "mine")}
          >
            <Text
              style={[
                styles.conflictChoiceBtnText,
                { color: choice === "mine" ? "#111827" : theme.textPrimary },
              ]}
            >
              {KEEP_MINE_LABEL}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID={`conflict-use-latest-${field}`}
            accessibilityRole="button"
            accessibilityLabel={`${USE_LATEST_LABEL} for ${fieldLabel}`}
            accessibilityState={{ selected: choice === "latest" }}
            style={[
              styles.conflictChoiceBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
              choice === "latest" && { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
            onPress={() => chooseConflictResolution(field, "latest")}
          >
            <Text
              style={[
                styles.conflictChoiceBtnText,
                { color: choice === "latest" ? "#FFFFFF" : theme.textPrimary },
              ]}
            >
              {USE_LATEST_LABEL}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const handleSave = () => {
    const trimmed = text.trim();
    if (!subtask || !trimmed || saving || !allConflictsResolved) return;

    const parsedMinutes = parseSubtaskDurationMinutes(durationText);
    const durationMinutes = parsedMinutes === undefined ? null : parsedMinutes;

    const { dirtyFields, changes, baseFields } = computeDirtyTodoFields(
      { text: trimmed, durationMinutes },
      openSaveBaseValues,
      SUBTASK_EDITABLE_TODO_FIELDS
    );
    const subtaskDirtyFields = dirtyFields.filter(
      (f): f is "text" | "durationMinutes" =>
        f === "text" || f === "durationMinutes"
    );
    const editMeta: SubtaskEditMeta = {
      dirtyFields: subtaskDirtyFields,
      payload: {
        ...(changes.text !== undefined ? { text: changes.text } : {}),
        ...(Object.prototype.hasOwnProperty.call(changes, "durationMinutes")
          ? { durationMinutes: changes.durationMinutes }
          : {}),
        ...(subtaskDirtyFields.length > 0 ? { baseFields } : {}),
      },
      draftValues: changes,
      baseFields,
      fromDraftSavedAt: openDraftSavedAt,
    };

    try {
      const result = onSave(
        {
          id: subtask.id,
          text: trimmed,
          durationMinutes,
        },
        editMeta
      );
      if (result && typeof (result as Promise<void>).then === "function") {
        triggerImpactHaptic();
        setSaving(true);
        (result as Promise<void>)
          .then(() => {
            onClose();
          })
          .catch((e) => {
            triggerErrorHaptic(hapticsEnabled);
            showError(getErrorMessage(e, "Couldn't save subtask"));
          })
          .finally(() => {
            setSaving(false);
          });
        return;
      }
      onClose();
    } catch (e) {
      triggerErrorHaptic(hapticsEnabled);
      showError(getErrorMessage(e, "Couldn't save subtask"));
    }
  };

  if (!visible || !subtask) return null;

  const isDirty =
    text.trim() !== openSaveBaseValues.text.trim() ||
    durationText !==
      (openSaveBaseValues.durationMinutes != null
        ? String(openSaveBaseValues.durationMinutes)
        : "");

  const requestClose = () => {
    if (saving) return;
    confirmDiscardIfNeeded(isDirty || hasConflictUI, () => {
      if (activeDraft) {
        onDiscardDraft?.();
      }
      onClose();
    });
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={requestClose}
      dismissAccessibilityLabel="Dismiss subtask editor"
      contentStyle={[
        styles.modalCard,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
          <View style={styles.headerRow}>
            <Text
              style={[styles.headerTitle, { color: theme.textPrimary }]}
              maxFontSizeMultiplier={1.3}
            >
              Edit Subtask
            </Text>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={requestClose}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Close subtask editor"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={20} color={theme.textMuted} />
            </TouchableOpacity>
          </View>

          {hasConflictUI && (
            <View
              testID="subtask-modal-conflict-banner"
              accessibilityLiveRegion="polite"
              style={[
                styles.conflictBanner,
                {
                  backgroundColor: "rgba(245, 158, 11, 0.12)",
                  borderColor: "rgba(245, 158, 11, 0.45)",
                },
              ]}
            >
              <Text style={[styles.conflictBannerText, { color: theme.textPrimary }]}>
                Changed on another device. Pick Keep mine or Use latest for each highlighted field.
              </Text>
            </View>
          )}

          <View
            style={[
              styles.formGroup,
              conflictFields.includes("text") && [
                styles.conflictFieldHighlight,
                { borderColor: "#F59E0B" },
              ],
            ]}
          >
            <Text style={[styles.label, { color: theme.textSecondary }]}>Title</Text>
            <TextInput
              style={[
                styles.textInput,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.inputBg,
                  borderColor: conflictFields.includes("text") ? "#F59E0B" : theme.inputBorder,
                },
              ]}
              value={text}
              onChangeText={(val) => {
                setText(val);
                if (conflictChoices.text === "latest") {
                  setConflictChoices((prev) => ({ ...prev, text: "mine" }));
                }
              }}
              placeholder="Subtask title"
              placeholderTextColor={theme.inputPlaceholder}
              multiline
              accessibilityLabel="Subtask title"
            />
            {renderConflictControls("text")}
          </View>

          <View
            style={[
              styles.formGroup,
              conflictFields.includes("durationMinutes") && [
                styles.conflictFieldHighlight,
                { borderColor: "#F59E0B" },
              ],
            ]}
          >
            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Duration (minutes, optional)
            </Text>
            <TextInput
              style={[
                styles.textInput,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.inputBg,
                  borderColor: conflictFields.includes("durationMinutes")
                    ? "#F59E0B"
                    : theme.inputBorder,
                },
              ]}
              value={durationText}
              onChangeText={(val) => {
                setDurationText(val.replace(/[^\d]/g, ""));
                if (conflictChoices.durationMinutes === "latest") {
                  setConflictChoices((prev) => ({ ...prev, durationMinutes: "mine" }));
                }
              }}
              placeholder="e.g. 15 (blank for none)"
              placeholderTextColor={theme.inputPlaceholder}
              keyboardType="number-pad"
              accessibilityLabel="Subtask duration in minutes"
            />
            {renderConflictControls("durationMinutes")}
          </View>

          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[
                styles.cancelBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={requestClose}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Cancel subtask edit"
            >
              <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                Cancel
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.saveBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: saving || !text.trim() || !allConflictsResolved ? 0.7 : 1,
                },
              ]}
              onPress={handleSave}
              disabled={saving || !text.trim() || !allConflictsResolved}
              accessibilityRole="button"
              accessibilityLabel="Save subtask"
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveBtnText}>Save</Text>
              )}
            </TouchableOpacity>
          </View>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.md,
  },
  headerTitle: {
    fontSize: typography.lg,
    fontWeight: "700",
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  formGroup: {
    marginBottom: spacing.md,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: "600",
    marginBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  textInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: typography.md,
    minHeight: 46,
  },
  actionsRow: {
    flexDirection: "row",
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: {
    fontSize: typography.md,
    fontWeight: "600",
  },
  saveBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: {
    color: "#FFFFFF",
    fontSize: typography.md,
    fontWeight: "700",
  },
  conflictBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
  conflictBannerText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  conflictFieldHighlight: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    backgroundColor: "rgba(245, 158, 11, 0.05)",
  },
  conflictBox: {
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  conflictValuesCol: {
    gap: 2,
  },
  conflictValueText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  conflictBtnsRow: {
    flexDirection: "row",
    gap: 8,
  },
  conflictChoiceBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  conflictChoiceBtnText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
});
