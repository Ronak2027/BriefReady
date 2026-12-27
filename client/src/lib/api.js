import axios from 'axios';

export const http = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api', withCredentials: true });

// A 401 on a protected call means the session ended; /auth/me and /auth/login are expected to 401.
http.interceptors.response.use(
  (r) => r,
  (err) => {
    const url = err.config?.url || '';
    if (err.response?.status === 401 && !url.includes('/auth/me') && !url.includes('/auth/login')) {
      window.dispatchEvent(new Event('session-expired'));
    }
    return Promise.reject(err);
  },
);

export const errMsg = (e, fallback = 'Something went wrong. Try again.') => e?.response?.data?.error?.message || (e?.code === 'ERR_NETWORK' ? 'Cannot reach the server.' : fallback);
export const errFields = (e) => e?.response?.data?.error?.fields || {};
export const errCode = (e) => e?.response?.data?.error?.code;
export const isCancel = (e) => axios.isCancel(e);

const d = (p) => p.then((r) => r.data);
export const api = {
  register: (b) => d(http.post('/auth/register', b)),
  login: (b) => d(http.post('/auth/login', b)),
  logout: () => http.post('/auth/logout'),
  me: () => d(http.get('/auth/me')),
  updateMe: (b) => d(http.patch('/auth/me', b)),
  updatePassword: (b) => http.patch('/auth/password', b),
  deleteAccount: (password) => http.delete('/auth/me', { data: { password } }),

  samples: () => d(http.get('/samples')),
  analyze: (b, signal) => d(http.post('/analyze', b, { signal, timeout: 60000 })),
  replyGuest: (b, signal) => d(http.post('/analyze/reply', b, { signal, timeout: 60000 })),

  stats: () => d(http.get('/briefs/stats')),
  briefs: (params) => d(http.get('/briefs', { params })),
  brief: (id) => d(http.get(`/briefs/${id}`)),
  patchBrief: (id, b) => d(http.patch(`/briefs/${id}`, b)),
  replyBrief: (id, b, signal) => d(http.post(`/briefs/${id}/reply`, b, { signal, timeout: 60000 })),
  undoReply: (id) => d(http.post(`/briefs/${id}/undo`)),
  resolveConflict: (id, b) => d(http.post(`/briefs/${id}/conflict`, b)),
  duplicateBrief: (id) => d(http.post(`/briefs/${id}/duplicate`)),
  deleteBrief: (id) => http.delete(`/briefs/${id}`),
  deleteAllBriefs: () => http.delete('/briefs'),

  admin: {
    stats: () => d(http.get('/admin/stats')),
    users: (params) => d(http.get('/admin/users', { params })),
    patchUser: (id, b) => d(http.patch(`/admin/users/${id}`, b)),
    deleteUser: (id) => http.delete(`/admin/users/${id}`),
    list: (kind) => d(http.get(`/admin/${kind}`)),
    create: (kind, b) => d(http.post(`/admin/${kind}`, b)),
    update: (kind, id, b) => d(http.patch(`/admin/${kind}/${id}`, b)),
    remove: (kind, id) => http.delete(`/admin/${kind}/${id}`),
    settings: () => d(http.get('/admin/settings')),
    saveSettings: (b) => d(http.put('/admin/settings', b)),
    logs: (params) => d(http.get('/admin/logs', { params })),
  },
};
