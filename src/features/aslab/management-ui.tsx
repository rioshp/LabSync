import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { styles } from '@/features/participation/ui';
import { mutationError } from '@/lib/mutations';

type Choice = { id: string; label: string };

export function OptionPicker({
  label,
  choices,
  selected,
  onSelect,
  disabled,
}: {
  label: string;
  choices: Choice[];
  selected: string;
  onSelect: (value: string) => void;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const text = choices.find((item) => item.id === selected)?.label ?? label;
  return (
    <View style={local.picker}>
      <AuthButton
        disabled={disabled}
        title={text}
        variant="outline"
        onPress={() => setExpanded((value) => !value)}
      />
      {expanded && !disabled ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={label}>
          {choices.length === 0 ? <Text style={styles.muted}>Belum ada pilihan aktif.</Text> : null}
          {choices.map((choice) => (
            <Pressable
              key={choice.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected === choice.id }}
              onPress={() => {
                onSelect(choice.id);
                setExpanded(false);
              }}
              style={[local.choice, choice.id === selected && local.selected]}
            >
              <Text style={styles.text}>{choice.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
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
  picker: { gap: 6 },
  choice: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderColor: BrandColors.line,
    borderWidth: 1,
    marginBottom: 4,
  },
  selected: { backgroundColor: BrandColors.soft, borderColor: BrandColors.ink },
});
