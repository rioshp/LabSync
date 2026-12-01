import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { Card, Feedback, Page } from '@/features/participation/ui';
import type { ManagedClass } from '@/lib/classes';
import type { Course } from '@/lib/courses';
import { mutate, newRequestId } from '@/lib/mutations';
import { sortByName, useManagement } from './management-data';
import { OptionPicker, useManagementAction } from './management-ui';

export function CourseForm() {
  return <MasterForm kind="course" />;
}

export function ClassForm() {
  return <MasterForm kind="class" />;
}

function MasterForm({ kind }: { kind: 'course' | 'class' }) {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { courses, classes, labs, retry } = useManagement({
    activeLabs: kind === 'class',
    courses: kind === 'class' || !!id,
    classes: kind === 'class' && !!id,
  });
  const resource = kind === 'course' ? courses : classes;
  const title = kind === 'course' ? 'mata kuliah' : 'kelas';
  const initialCourse =
    kind === 'course' ? courses.data?.find((item) => item.id === id) : undefined;
  const initialClass = kind === 'class' ? classes.data?.find((item) => item.id === id) : undefined;
  const activeCourses = (courses.data ?? []).filter((item) => item.status === 'active');
  const courseOptions = sortByName(activeCourses).map((item) => ({
    id: item.id,
    label: item.name,
  }));
  if (initialClass && !courseOptions.some((item) => item.id === initialClass.courseId))
    courseOptions.push({ id: initialClass.courseId, label: initialClass.courseName });
  return (
    <Page detail title={`${id ? 'Ubah' : 'Tambah'} ${title}`}>
      <Feedback {...resource} retry={retry} />
      {kind === 'class' ? (
        <>
          <Feedback {...courses} retry={retry} />
          <Feedback {...labs} retry={retry} />
        </>
      ) : null}
      {!resource.loading && !resource.error ? (
        id && !initialCourse && !initialClass ? (
          <Card title="Data tidak dapat dikelola." />
        ) : (
          <MasterEditor
            kind={kind}
            key={id ?? kind}
            id={id}
            course={initialCourse}
            classroom={initialClass}
            courses={courseOptions}
            labs={sortByName(labs.items).map((item) => ({ id: item.id, label: item.name }))}
          />
        )
      ) : null}
    </Page>
  );
}

type Choice = { id: string; label: string };

function MasterEditor({
  id,
  kind,
  course,
  classroom,
  courses,
  labs,
}: {
  id?: string;
  kind: 'class' | 'course';
  course?: Course;
  classroom?: ManagedClass;
  courses: Choice[];
  labs: Choice[];
}) {
  const [requestId] = useState(newRequestId);
  const [name, setName] = useState(course?.name ?? classroom?.name ?? '');
  const [code, setCode] = useState(course?.code ?? '');
  const [courseId, setCourseId] = useState(classroom?.courseId ?? '');
  const [labId, setLabId] = useState(classroom?.labId ?? '');
  const [timeZone, setTimeZone] = useState(classroom?.timeZone ?? 'Asia/Jakarta');
  const action = useManagementAction();

  async function save() {
    const done = await action.run(() =>
      kind === 'course'
        ? mutate(id ? 'updateCourse' : 'createCourse', { courseId: id, requestId, name, code })
        : mutate(id ? 'updateClass' : 'createClass', {
            classId: id,
            requestId,
            name,
            courseId,
            labId,
            timeZone,
          }),
    );
    if (done) {
      if (router.canGoBack()) router.back();
      else router.replace('/aslab/lab');
    }
  }

  return (
    <Card>
      <AuthField
        label={kind === 'course' ? 'Nama mata kuliah' : 'Nama kelas'}
        value={name}
        onChangeText={setName}
        maxLength={100}
        editable={!action.busy}
      />
      {kind === 'course' ? (
        <AuthField
          label="Kode mata kuliah (opsional)"
          value={code}
          onChangeText={setCode}
          maxLength={30}
          editable={!action.busy}
        />
      ) : (
        <>
          <OptionPicker
            label="Pilih mata kuliah aktif"
            choices={courses}
            selected={courseId}
            onSelect={setCourseId}
            disabled={action.busy}
          />
          <OptionPicker
            label="Pilih ruangan lab aktif"
            choices={labs}
            selected={labId}
            onSelect={setLabId}
            disabled={action.busy || !!classroom?.unfinishedSessionCount}
          />
          <AuthField
            label="Zona waktu IANA"
            value={timeZone}
            onChangeText={setTimeZone}
            autoCapitalize="none"
            editable={!action.busy}
          />
        </>
      )}
      <AuthError message={action.error} />
      <AuthButton
        title="Simpan"
        busy={action.busy}
        disabled={!name.trim() || (kind === 'class' && (!courseId || !labId || !timeZone.trim()))}
        onPress={() => void save()}
      />
    </Card>
  );
}
