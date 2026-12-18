/*
 * NEBULA STATION — app/ui.js
 * Basic UI overlay: topbar with agent count, station status and SSE
 * connection status. Rendered as crisp DOM over the CRT canvas.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

export class UI {
  constructor({ containerId = 'ui' } = {}) {
    this.container = document.getElementById(containerId);
    this.elCount = document.getElementById('agent-count');
    this.elStatus = document.getElementById('station-status');
    this.elDot = document.getElementById('sse-dot');
    this.elSse = document.getElementById('sse-indicator');
    this.elDetail = document.getElementById('status-detail');

    this._agentCount = 0;
    this._status = 'idle';
    this._connected = false;

    this._apply();
  }

  /* ---------------------------------------------------------------- updates */

  setAgentCount(n) {
    this._agentCount = n;
    if (this.elCount) this.elCount.textContent = n;
    return this;
  }

  setStatus(status) {
    this._status = status;
    if (this.elStatus) this.elStatus.textContent = status;
    return this;
  }

  setSse(connected) {
    this._connected = connected;
    if (this.elDot) {
      this.elDot.className = connected ? 'dot online' : 'dot';
    }
    if (this.elSse) {
      this.elSse.innerHTML = connected
        ? '<span class="dot online"></span>SSE live'
        : '<span class="dot"></span>SSE disconnected';
    }
    return this;
  }

  setConveyorCount(n) {
    // conveyor count shown in the detail line when available
    if (this.elDetail) {
      this.elDetail.textContent = `sidecar: http://localhost:8787/api/events  •  belts: ${n}`;
    }
    return this;
  }

  notify(message) {
    // Ephemeral topbar status flash.
    const prev = this._status;
    this.setStatus(message);
    setTimeout(() => this.setStatus(prev), 1500);
  }

  _apply() {
    if (this.elCount) this.elCount.textContent = this._agentCount;
    if (this.elStatus) this.elStatus.textContent = this._status;
  }
}
