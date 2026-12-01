export function canOperateClass(data: Record<string, unknown>, uid: string, role: unknown) {
  if (role === 'aslab') return data.aslabUid === uid;
  if (role !== 'asisten') return false;
  return Array.isArray(data.asprakUids) && data.asprakUids.includes(uid);
}
