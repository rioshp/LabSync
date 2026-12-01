export type Role = 'aslab' | 'asisten' | 'praktikan';

type Profile = {
  displayName: string;
  accountStatus: 'active' | 'disabled';
};

export type UserProfile = Profile &
  ({ role: 'aslab' | 'asisten'; nim: null } | { role: 'praktikan'; nim: string });
