import { API_BASE_URL } from '../config/environment';

const AGENT_LOCAL_URL = 'http://127.0.0.1:47763/device-id';

/**
 * Right after login, tells the Employee Tracking system which device this is, so it
 * assigns that device to the employee who just logged in. Best-effort only: if the
 * tracking agent isn't installed/running on this PC, this silently does nothing --
 * it must never block or slow down login.
 */
export function reportDeviceToTracking() {
  fetch(AGENT_LOCAL_URL)
    .then((r) => r.json())
    .then(({ device_id }) => {
      if (!device_id) return;
      return fetch(`${API_BASE_URL}/auth/report-device`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id }),
      });
    })
    .catch(() => {}); // agent not installed/running here -- fine, nothing to report
}
