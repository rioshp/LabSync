import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheetModal } from '@/components/labsync-brand';
import { BrandColors } from '@/constants/theme';
import { styles } from '@/features/participation/ui';
import { mutationError } from '@/lib/mutations';

type Choice = { id: string; label: string };

export function OptionPicker({
  label,
  placeholder,
  choices,
  selected,
  onSelect,
  disabled,
}: {
  label: string;
  placeholder?: string;
  choices: Choice[];
  selected: string;
  onSelect: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = choices.find((item) => item.id === selected);
  const displayText = current?.label ?? placeholder ?? `Pilih ${label.toLowerCase()}`;

  return (
    <View style={local.picker}>
      <Text style={local.fieldLabel}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${displayText}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          local.inputBox,
          disabled && local.disabled,
          pressed && styles.pressed,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[local.inputText, !current && local.placeholderText]}
        >
          {displayText}
        </Text>
        <SymbolView
          name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'keyboard_arrow_down' } as never}
          tintColor={BrandColors.muted}
          size={18}
        />
      </Pressable>

      <BottomSheetModal
        visible={open && !disabled}
        title={label}
        onClose={() => setOpen(false)}
      >
        <View accessibilityRole="radiogroup" accessibilityLabel={label} style={local.optionList}>
          {choices.length === 0 ? (
            <Text style={styles.muted}>Belum ada pilihan aktif.</Text>
          ) : (
            choices.map((choice) => {
              const isSelected = choice.id === selected;
              return (
                <Pressable
                  key={choice.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: isSelected }}
                  onPress={() => {
                    onSelect(choice.id);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [
                    local.choice,
                    isSelected && local.selected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[local.choiceText, isSelected && local.choiceTextSelected]}>
                    {choice.label}
                  </Text>
                  {isSelected ? (
                    <SymbolView
                      name={{ ios: 'checkmark', android: 'check', web: 'check' } as never}
                      tintColor={BrandColors.paper}
                      size={16}
                    />
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      </BottomSheetModal>
    </View>
  );
}

export function useManagementAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(mutationError(err));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return { busy, error, run };
}

const local = StyleSheet.create({
  picker: {
    gap: 6,
  },
  fieldLabel: {
    color: BrandColors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  inputBox: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.inputBorder,
    backgroundColor: BrandColors.paper,
  },
  inputText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: BrandColors.ink,
  },
  placeholderText: {
    color: BrandColors.muted,
    fontWeight: '500',
  },
  disabled: {
    opacity: 0.5,
  },
  optionList: {
    gap: 8,
  },
  choice: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderColor: BrandColors.line,
    borderWidth: 1,
    backgroundColor: BrandColors.paper,
  },
  selected: {
    backgroundColor: BrandColors.ink,
    borderColor: BrandColors.ink,
  },
  choiceText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  choiceTextSelected: {
    color: BrandColors.paper,
  },
});
