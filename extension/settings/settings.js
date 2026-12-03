'use strict';

const status = document.querySelector('#status');
const switches = [...document.querySelectorAll('input')];

async function load() {
  try {
    const values = await chrome.storage.local.get(switches.map(input => input.id));
    for (const input of switches) {
      input.checked = values[input.id] === true;
      input.disabled = false;
      input.addEventListener('change', async () => {
        const enabled = input.checked;
        input.disabled = true;
        status.textContent = '';
        try {
          await chrome.storage.local.set({ [input.id]: enabled });
        } catch {
          input.checked = !enabled;
          status.textContent = '保存失败，请重试';
        } finally {
          input.disabled = false;
        }
      });
    }
  } catch {
    status.textContent = '设置暂不可用，请重新打开';
  }
}

load();
