import { useState } from 'react';
import { Text, View } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { BottomSheetModal } from '@/components/labsync-brand';
import { useManagementAction } from '@/features/aslab/management-ui';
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
  const [requestId] = useState(newRequestId);
  const [moduleTitle, setModuleTitle] = useState(session?.module ?? '');
  const [room, setRoom] = useState(session?.room ?? labName ?? '');
  const [date, setDate] = useState(
    () => session?.date ?? classLocalDateTime(new Date(), timeZone).date,
  );
  const [endDate, setEndDate] = useState(() => session?.endDate ?? date);
  const [startTime, setStartTime] = useState(session?.startTime ?? '08:00');
  const [endTime, setEndTime] = useState(session?.endTime ?? '10:00');
  const [picker, setPicker] = useState<'start' | 'end' | null>(null);
  const action = useManagementAction();

  async function save() {
    const done = await action.run(async () => {
      const fields = {
        classId: classInfo.id,
        moduleTitle,
        room,
        startsAt: zonedDateTimeToEpochMs(date, startTime, timeZone),
        endsAt: zonedDateTimeToEpochMs(endDate, endTime, timeZone),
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
      <AuthField
        label="Label ruang"
        value={room}
        onChangeText={setRoom}
        maxLength={120}
        editable={!action.busy}
      />
      <Text style={styles.formHint}>
        {labId
          ? (labName ?? 'Laboratorium kelas')
          : 'Hubungi Aslab untuk menyiapkan laboratorium kelas.'}
      </Text>
      <DatePickerField
        label="Tanggal mulai"
        value={date}
        onChange={(next) => {
          if (endDate === date) setEndDate(next);
          setDate(next);
        }}
      />
      <DatePickerField label="Tanggal selesai" value={endDate} onChange={setEndDate} />
      <View style={styles.timeRow}>
        <View style={styles.timeField}>
          <TimePickerField
            label="Mulai"
            value={startTime}
            open={picker === 'start'}
            onToggle={() => setPicker(picker === 'start' ? null : 'start')}
          />
        </View>
        <View style={styles.timeField}>
          <TimePickerField
            label="Selesai"
            value={endTime}
            open={picker === 'end'}
            onToggle={() => setPicker(picker === 'end' ? null : 'end')}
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
        disabled={!labId || !moduleTitle.trim() || !room.trim()}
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
