// A quote or an email that names a bank account which is not Olira's (white-hat SEC-30): the server
// asks once (lib/other-account.js), and this puts the question to the person who is sending it.
import { confirmDialog } from '../admin/api.js';

/** post(more) sends it; more goes into the body. Resolves to the answer, or null when the person looks at it again first. */
export async function askingAboutAccount(post) {
  try { return await post({}); } catch (x) {
    if (x.data?.code !== 'other_account') throw x;
    return (await confirmDialog({ title: 'Another bank account?', body: x.message, confirm: 'Yes, go on', cancel: 'Look at it again' })) ? post({ otherAccount: true }) : null;
  }
}
