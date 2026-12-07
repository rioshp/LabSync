import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { BottomSheetModal } from '@/components/labsync-brand';
import { BrandColors } from '@/constants/theme';
import { useManagementAction } from '@/features/aslab/management-ui';
import { useLabs } from '@/features/labs/useLabs';
import { mutate, newRequestId } from '@/lib/mutations';

import { styles } from './assistant-practicum.styles';
import { DatePickerField, TimePickerField, TimePickerPanel } from './date-time-pickers';
import { classLocalDateTime, zonedDateTimeToEpochMs } from './time';
import type { AcademicClass, AcademicSession } from './types';

export function SessionScheduleForm({
  classInfo,
  session,
  onClose,
  dialog,
}: {
  classInfo: Pick<AcademicClass, 'id' | 'timeZone' | 'labId' | 'labName'>;
  session?: AcademicSession;
  onClose: () => void;
  dialog?: { title: string; subtitle?: string };
}) {
  const { timeZone, labId, labName } = classInfo;
  const labsState = useLabs(true);
  const [requestId] = useState(newRequestId);
  const [moduleTitle, setModuleTitle] = useState(session?.module ?? '');
  const [selectedLabId, setSelectedLabId] = useState(session?.labId ?? labId ?? '');
  const [room, setRoom] = useState(session?.room ?? labName ?? '');
  const [roomOpen, setRoomOpen] = useState(false);
  const [date, setDate] = useState(
    () => session?.date ?? classLocalDateTime(new Date(), timeZone).date,
  );
  const [startTime, setStartTime] = useState(session?.startTime ?? '08:00');
  const [endTime, setEndTime] = useState(session?.endTime ?? '10:00');
  const [picker, setPicker] = useState<'start' | 'end' | null>(null);
  const action = useManagementAction();

  const labChoices = (() => {
    const list = labsState.items
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
      }));
    const currentRoom = room.trim();
    if (currentRoom && !list.some((item) => item.id === selectedLabId || item.name === currentRoom)) {
      list.unshift({
        id: selectedLabId || `current:${currentRoom}`,
        name: currentRoom,
        description: labName === currentRoom ? 'Ruangan default kelas' : '',
      });
    }
    return list;
  })();

  const effectiveLabId =
    selectedLabId && !selectedLabId.startsWith('current:') ? selectedLabId : '';

  async function save() {
    const done = await action.run(async () => {
      const fields = {
        classId: classInfo.id,
        labId: effectiveLabId,
        moduleTitle,
        room,
        startsAt: zonedDateTimeToEpochMs(date, startTime, timeZone),
        endsAt: zonedDateTimeToEpochMs(date, endTime, timeZone),
      };
      if (session) await mutate('updateSession', { ...fields, sessionId: session.id });
      else await mutate('createSession', { ...fields, requestId });
    });
    if (done) onClose();
  }

  const fields = (
    <>
      <AuthField
        label="Topik atau modul"
        value={moduleTitle}
        onChangeText={setModuleTitle}
        maxLength={120}
        editable={!action.busy}
      />
      <View style={local.fieldWrap}>
        <Text style={local.fieldLabel}>Ruangan lab</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Ruangan lab: ${room || 'Pilih ruangan lab'}`}
          disabled={action.busy}
          onPress={() => {
            setPicker(null);
            setRoomOpen((prev) => !prev);
          }}
          style={({ pressed }) => [
            local.dropdownTrigger,
            roomOpen && local.dropdownTriggerActive,
            action.busy && local.disabled,
            pressed && local.pressed,
          ]}
        >
          <SymbolView
            name={{ ios: 'mappin.and.ellipse', android: 'location_on', web: 'location_on' } as never}
            size={16}
            tintColor={room ? BrandColors.ink : BrandColors.muted}
          />
          <Text numberOfLines={1} style={[local.dropdownText, !room && local.placeholderText]}>
            {room || (labsState.loading ? 'Memuat ruangan...' : 'Pilih ruangan lab')}
          </Text>
          <SymbolView
            name={{
              ios: roomOpen ? 'chevron.up' : 'chevron.down',
              android: roomOpen ? 'keyboard_arrow_up' : 'keyboard_arrow_down',
              web: roomOpen ? 'keyboard_arrow_up' : 'keyboard_arrow_down',
            } as never}
            size={18}
            tintColor={BrandColors.muted}
          />
        </Pressable>
        {roomOpen ? (
          <View style={local.dropdownPanel}>
            {labsState.loading && labChoices.length === 0 ? (
              <Text style={local.emptyText}>Memuat daftar ruangan...</Text>
            ) : labChoices.length === 0 ? (
              <Text style={local.emptyText}>Belum ada ruangan lab aktif.</Text>
            ) : (
              labChoices.map((item) => {
                const selected = item.id === selectedLabId || (!selectedLabId && item.name === room);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      setSelectedLabId(item.id);
                      setRoom(item.name);
                      setRoomOpen(false);
                    }}
                    style={({ pressed }) => [
                      local.optionRow,
                      selected && local.optionRowSelected,
                      pressed && local.pressed,
                    ]}
                  >
                    <View style={local.optionInfo}>
                      <Text
                        numberOfLines={1}
                        style={[local.optionTitle, selected && local.optionTitleSelected]}
                      >
                        {item.name}
                      </Text>
                      {item.description ? (
                        <Text
                          numberOfLines={1}
                          style={[local.optionSub, selected && local.optionSubSelected]}
                        >
                          {item.description}
                        </Text>
                      ) : null}
                    </View>
                    {selected ? (
                      <SymbolView
                        name={{ ios: 'checkmark', android: 'check', web: 'check' } as never}
                        size={16}
                        tintColor={BrandColors.paper}
                      />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </View>
        ) : null}
        {!effectiveLabId ? (
          <Text style={styles.formHint}>Pilih ruangan laboratorium aktif untuk sesi ini.</Text>
        ) : null}
      </View>
      <DatePickerField label="Tanggal" value={date} onChange={setDate} />
      <View style={styles.timeRow}>
        <View style={styles.timeField}>
          <TimePickerField
            label="Mulai"
            value={startTime}
            open={picker === 'start'}
            onToggle={() => {
              setRoomOpen(false);
              setPicker(picker === 'start' ? null : 'start');
            }}
          />
        </View>
        <View style={styles.timeField}>
          <TimePickerField
            label="Selesai"
            value={endTime}
            open={picker === 'end'}
            onToggle={() => {
              setRoomOpen(false);
              setPicker(picker === 'end' ? null : 'end');
            }}
          />
        </View>
      </View>
      {picker === 'start' ? (
        <TimePickerPanel
          title="Pilih jam mulai"
          value={startTime}
          onChange={setStartTime}
          onDone={() => setPicker(null)}
        />
      ) : null}
      {picker === 'end' ? (
        <TimePickerPanel
          title="Pilih jam selesai"
          value={endTime}
          onChange={setEndTime}
          onDone={() => setPicker(null)}
        />
      ) : null}
      <Text style={styles.formHint}>{timeZone}</Text>
      <AuthError message={action.error} />
      <AuthButton
        title="Simpan"
        busy={action.busy}
        disabled={!effectiveLabId || !moduleTitle.trim() || !room.trim()}
        onPress={() => void save()}
      />
      <AuthButton title="Batal" disabled={action.busy} variant="outline" onPress={onClose} />
    </>
  );
  return dialog ? (
    <BottomSheetModal
      visible
      title={dialog.title}
      subtitle={dialog.subtitle}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      {fields}
    </BottomSheetModal>
  ) : (
    fields
  );
}

const local = StyleSheet.create({
  fieldWrap: {
    gap: 6,
  },
  fieldLabel: {
    color: BrandColors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  dropdownTrigger: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.inputBorder,
    backgroundColor: BrandColors.paper,
  },
  dropdownTriggerActive: {
    borderColor: BrandColors.ink,
  },
  dropdownText: {
    flex: 1,
    color: BrandColors.ink,
    fontSize: 14.5,
    fontWeight: '600',
  },
  placeholderText: {
    color: BrandColors.muted,
    fontWeight: '500',
  },
  dropdownPanel: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    padding: 8,
    gap: 6,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: BrandColors.soft,
  },
  optionRowSelected: {
    backgroundColor: BrandColors.ink,
  },
  optionInfo: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    color: BrandColors.ink,
    fontSize: 13.5,
    fontWeight: '700',
  },
  optionTitleSelected: {
    color: BrandColors.paper,
  },
  optionSub: {
    color: BrandColors.muted,
    fontSize: 12,
  },
  optionSubSelected: {
    color: 'rgba(255, 255, 255, 0.72)',
  },
  emptyText: {
    color: BrandColors.muted,
    fontSize: 13,
    padding: 8,
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.78,
  },
});
