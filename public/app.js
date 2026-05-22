// ─── STATE MANAGEMENT ────────────────────────────────────────────────────────
let selectedUserFile = null;
let selectedExchangeFile = null;
let activeTab = 'matched';
let currentRunId = null;
let reconciliationChart = null;

// Report data caches for fast local searching & tab switching
let reportData = {
  matched: [],
  conflicting: [],
  unmatchedUser: [],
  unmatchedExchange: [],
  flagged: []
};

// ─── DOM ELEMENTS ────────────────────────────────────────────────────────────
const userDropZone = document.getElementById('user-drop-zone');
const exchangeDropZone = document.getElementById('exchange-drop-zone');
const userFileInput = document.getElementById('userFile');
const exchangeFileInput = document.getElementById('exchangeFile');
const btnReconcile = document.getElementById('btn-reconcile');
const loadingOverlay = document.getElementById('loading-overlay');
const resultsSection = document.getElementById('results-section');
const displayRunId = document.getElementById('display-run-id');
const btnDownloadCsv = document.getElementById('btn-download-csv');
const searchInput = document.getElementById('table-search');
const resultsCountDisplay = document.getElementById('results-count-display');

// Stat Count elements
const countMatched = document.getElementById('count-matched');
const countConflicting = document.getElementById('count-conflicting');
const countUnmatchedUser = document.getElementById('count-unmatched-user');
const countUnmatchedExchange = document.getElementById('count-unmatched-exchange');
const countFlagged = document.getElementById('count-flagged');

// ─── INITIALIZATION & LISTENERS ──────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  setupDragAndDrop(userDropZone, userFileInput, 'user');
  setupDragAndDrop(exchangeDropZone, exchangeFileInput, 'exchange');

  btnReconcile.addEventListener('click', triggerReconciliation);
  btnDownloadCsv.addEventListener('click', downloadCsvReport);
  
  // Hide loading by default
  loadingOverlay.classList.add('hidden');
});

// ─── DRAG AND DROP HANDLERS ──────────────────────────────────────────────────
function setupDragAndDrop(dropZone, fileInput, fileType) {
  // Clicking the drop zone triggers file input click
  dropZone.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', (e) => {
    handleFileSelection(e.target.files[0], dropZone, fileType);
  });

  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('dragover');
    }, false);
  });

  dropZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const file = dt.files[0];
    if (file && file.name.toLowerCase().endsWith('.csv')) {
      fileInput.files = dt.files;
      handleFileSelection(file, dropZone, fileType);
    } else {
      alert('Please upload a valid CSV file.');
    }
  }, false);
}

function handleFileSelection(file, dropZone, fileType) {
  if (!file) return;

  if (fileType === 'user') {
    selectedUserFile = file;
    document.getElementById('user-title').textContent = file.name;
    document.getElementById('user-sub').textContent = `${(file.size / 1024).toFixed(2)} KB`;
    document.getElementById('user-icon').className = 'fa-solid fa-file-circle-check';
    dropZone.classList.add('active-uploaded');
  } else {
    selectedExchangeFile = file;
    document.getElementById('exchange-title').textContent = file.name;
    document.getElementById('exchange-sub').textContent = `${(file.size / 1024).toFixed(2)} KB`;
    document.getElementById('exchange-icon').className = 'fa-solid fa-file-circle-check';
    dropZone.classList.add('active-uploaded');
  }

  // Enable reconcile button only when both files are selected
  if (selectedUserFile && selectedExchangeFile) {
    btnReconcile.disabled = false;
  }
}

// ─── RECONCILIATION API TRIGGERS ─────────────────────────────────────────────
async function triggerReconciliation() {
  if (!selectedUserFile || !selectedExchangeFile) return;

  loadingOverlay.classList.remove('hidden');
  resultsSection.classList.add('hidden');

  const formData = new FormData();
  formData.append('userFile', selectedUserFile);
  formData.append('exchangeFile', selectedExchangeFile);
  formData.append('timestampToleranceSeconds', document.getElementById('timestampTolerance').value);
  formData.append('quantityTolerancePct', document.getElementById('quantityTolerance').value);
  formData.append('proximityWindowSeconds', document.getElementById('proximityWindow').value);

  try {
    const response = await fetch('/reconcile', {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error || 'Failed to trigger reconciliation');
    }

    const initResult = await response.json();
    currentRunId = initResult.runId;
    displayRunId.textContent = currentRunId;

    // Fetch reports
    await fetchReportDetails(currentRunId);
  } catch (err) {
    alert(`Error: ${err.message}`);
    loadingOverlay.classList.add('hidden');
  }
}

async function fetchReportDetails(runId) {
  try {
    // 1. Fetch full report summary & entries
    const reportRes = await fetch(`/report/${runId}`);
    if (!reportRes.ok) throw new Error('Failed to fetch full report');
    const fullReport = await reportRes.json();

    // 2. Fetch flagged rows (ingestion errors)
    const flaggedRes = await fetch(`/report/${runId}/flagged`);
    if (!flaggedRes.ok) throw new Error('Failed to fetch flagged ingestion rows');
    const flaggedReport = await flaggedRes.json();

    // Clear caches
    reportData = {
      matched: [],
      conflicting: [],
      unmatchedUser: [],
      unmatchedExchange: [],
      flagged: flaggedReport.flagged || []
    };

    // Distribute entries by categories
    fullReport.entries.forEach(entry => {
      if (entry.category === 'MATCHED') {
        reportData.matched.push(entry);
      } else if (entry.category === 'CONFLICTING') {
        reportData.conflicting.push(entry);
      } else if (entry.category === 'UNMATCHED_USER') {
        reportData.unmatchedUser.push(entry);
      } else if (entry.category === 'UNMATCHED_EXCHANGE') {
        reportData.unmatchedExchange.push(entry);
      }
    });

    // Populate Counts
    countMatched.textContent = reportData.matched.length;
    countConflicting.textContent = reportData.conflicting.length;
    countUnmatchedUser.textContent = reportData.unmatchedUser.length;
    countUnmatchedExchange.textContent = reportData.unmatchedExchange.length;
    countFlagged.textContent = reportData.flagged.length;

    // Build Chart
    renderChart(
      reportData.matched.length,
      reportData.conflicting.length,
      reportData.unmatchedUser.length,
      reportData.unmatchedExchange.length,
      reportData.flagged.length
    );

    // Switch to active tab to render the table rows
    switchTab('matched');

    loadingOverlay.classList.add('hidden');
    resultsSection.classList.remove('hidden');

    // Scroll smoothly to results
    resultsSection.scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    alert(`Error loading report details: ${err.message}`);
    loadingOverlay.classList.add('hidden');
  }
}

// ─── TAB NAVIGATION & RENDERING ──────────────────────────────────────────────
function switchTab(tabName) {
  activeTab = tabName;

  // Toggle active class in tab buttons
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.getElementById(`tab-btn-${tabName}`).classList.add('active');

  // Show corresponding table, hide others
  document.querySelectorAll('.data-table').forEach(table => table.classList.add('hidden'));

  let activeTableId = '';
  if (tabName === 'matched') activeTableId = 'table-matched';
  else if (tabName === 'conflicting') activeTableId = 'table-conflicting';
  else if (tabName === 'unmatched-user') activeTableId = 'table-unmatched-user';
  else if (tabName === 'unmatched-exchange') activeTableId = 'table-unmatched-exchange';
  else if (tabName === 'flagged') activeTableId = 'table-flagged';

  document.getElementById(activeTableId).classList.remove('hidden');
  
  // Clear search input for a clean display
  searchInput.value = '';
  
  // Render active rows
  renderActiveTable();
}

function renderActiveTable(filteredData = null) {
  const tableEmpty = document.getElementById('table-empty');
  tableEmpty.classList.add('hidden');

  let rowsHtml = '';
  const data = filteredData || getActiveDataArray();

  resultsCountDisplay.textContent = `Showing ${data.length} entries`;

  if (data.length === 0) {
    tableEmpty.classList.remove('hidden');
  }

  // Helper date formatting
  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleString();
  };

  const getTxTypeBadge = (type) => {
    if (!type) return '';
    let badgeClass = 'badge-cell ';
    if (type === 'BUY') badgeClass += 'badge-buy';
    else if (type === 'SELL') badgeClass += 'badge-sell';
    else if (type === 'TRANSFER_OUT') badgeClass += 'badge-trans-out';
    else if (type === 'TRANSFER_IN') badgeClass += 'badge-trans-in';
    return `<span class="${badgeClass}">${type}</span>`;
  };

  if (activeTab === 'matched') {
    const tbody = document.getElementById('body-matched');
    data.forEach(entry => {
      const u = entry.userTransaction;
      const e = entry.exchangeTransaction;
      rowsHtml += `
        <tr>
          <td><strong>${u.asset}</strong></td>
          <td>${getTxTypeBadge(u.type)}</td>
          <td class="col-user-source">${u.transactionId}</td>
          <td class="col-user-source font-mono">${u.quantity}</td>
          <td class="col-user-source">${formatDate(u.timestamp)}</td>
          <td class="col-exchange-source">${e.transactionId}</td>
          <td class="col-exchange-source font-mono">${e.quantity}</td>
          <td class="col-exchange-source">${formatDate(e.timestamp)}</td>
          <td><div class="reason-text"><i class="fa-solid fa-circle-info text-matched"></i> ${entry.reason}</div></td>
        </tr>
      `;
    });
    tbody.innerHTML = rowsHtml;
  } 
  
  else if (activeTab === 'conflicting') {
    const tbody = document.getElementById('body-conflicting');
    data.forEach(entry => {
      const u = entry.userTransaction || {};
      const e = entry.exchangeTransaction || {};
      
      const userDetails = u.transactionId ? `
        <div class="conflict-detail">
          <strong>ID:</strong> ${u.transactionId}<br>
          <strong>Qty:</strong> ${u.quantity}<br>
          <strong>Time:</strong> ${formatDate(u.timestamp)}
        </div>
      ` : '<span class="reason-error">None</span>';

      const exchangeDetails = e.transactionId ? `
        <div class="conflict-detail">
          <strong>ID:</strong> ${e.transactionId}<br>
          <strong>Qty:</strong> ${e.quantity}<br>
          <strong>Time:</strong> ${formatDate(e.timestamp)}
        </div>
      ` : '<span class="reason-error">None</span>';

      rowsHtml += `
        <tr>
          <td><strong>${u.asset || e.asset || '--'}</strong></td>
          <td>${getTxTypeBadge(u.type || e.type)}</td>
          <td class="col-user-source">${userDetails}</td>
          <td class="col-exchange-source">${exchangeDetails}</td>
          <td><div class="reason-text cell-diff-warning"><i class="fa-solid fa-triangle-exclamation"></i> ${entry.reason}</div></td>
        </tr>
      `;
    });
    tbody.innerHTML = rowsHtml;
  }

  else if (activeTab === 'unmatched-user' || activeTab === 'unmatched-exchange') {
    const tbody = document.getElementById(activeTab === 'unmatched-user' ? 'body-unmatched-user' : 'body-unmatched-exchange');
    data.forEach(entry => {
      const tx = activeTab === 'unmatched-user' ? entry.userTransaction : entry.exchangeTransaction;
      rowsHtml += `
        <tr>
          <td><strong>${tx.transactionId}</strong></td>
          <td>${formatDate(tx.timestamp)}</td>
          <td>${getTxTypeBadge(tx.type)}</td>
          <td><strong>${tx.asset}</strong></td>
          <td class="font-mono">${tx.quantity}</td>
          <td>${tx.priceUsd ? '$' + tx.priceUsd : '--'}</td>
          <td class="font-mono">${tx.fee}</td>
          <td><span class="reason-text reason-error"><i class="fa-solid fa-circle-xmark"></i> ${entry.reason}</span></td>
        </tr>
      `;
    });
    tbody.innerHTML = rowsHtml;
  }

  else if (activeTab === 'flagged') {
    const tbody = document.getElementById('body-flagged');
    data.forEach(row => {
      const issuesHtml = row.issues.map(i => `
        <div class="issue-log">
          <span class="issue-field">${i.field}</span>: 
          <span class="issue-reason">${i.reason}</span> 
          (Received value: <span class="issue-val">"${i.rawValue || ''}"</span>)
        </div>
      `).join('');

      rowsHtml += `
        <tr>
          <td><span class="badge-cell ${row.source === 'user' ? 'badge-buy' : 'badge-trans-in'}">${row.source.toUpperCase()}</span></td>
          <td>
            <div class="raw-row-json">
              <code>${JSON.stringify(row.rawRow)}</code>
            </div>
          </td>
          <td>${issuesHtml}</td>
        </tr>
      `;
    });
    tbody.innerHTML = rowsHtml;
  }
}

function getActiveDataArray() {
  if (activeTab === 'matched') return reportData.matched;
  if (activeTab === 'conflicting') return reportData.conflicting;
  if (activeTab === 'unmatched-user') return reportData.unmatchedUser;
  if (activeTab === 'unmatched-exchange') return reportData.unmatchedExchange;
  if (activeTab === 'flagged') return reportData.flagged;
  return [];
}

// ─── SEARCH & FILTERING ──────────────────────────────────────────────────────
function handleSearch() {
  const query = searchInput.value.toLowerCase().trim();
  const baseData = getActiveDataArray();

  if (!query) {
    renderActiveTable(baseData);
    return;
  }

  const filtered = baseData.filter(item => {
    // Flagged table has separate search fields
    if (activeTab === 'flagged') {
      const sourceMatch = item.source.toLowerCase().includes(query);
      const jsonMatch = JSON.stringify(item.rawRow).toLowerCase().includes(query);
      const issueMatch = item.issues.some(i => i.reason.toLowerCase().includes(query) || i.field.toLowerCase().includes(query));
      return sourceMatch || jsonMatch || issueMatch;
    }

    // Unmatched tables
    const tx = activeTab === 'unmatched-user' ? item.userTransaction : item.exchangeTransaction;
    if (activeTab === 'unmatched-user' || activeTab === 'unmatched-exchange') {
      return (
        tx.transactionId.toLowerCase().includes(query) ||
        tx.asset.toLowerCase().includes(query) ||
        tx.type.toLowerCase().includes(query) ||
        item.reason.toLowerCase().includes(query)
      );
    }

    // Matched and Conflicting tables
    const u = item.userTransaction || {};
    const e = item.exchangeTransaction || {};
    return (
      (u.transactionId && u.transactionId.toLowerCase().includes(query)) ||
      (e.transactionId && e.transactionId.toLowerCase().includes(query)) ||
      (u.asset && u.asset.toLowerCase().includes(query)) ||
      (e.asset && e.asset.toLowerCase().includes(query)) ||
      (u.type && u.type.toLowerCase().includes(query)) ||
      (e.type && e.type.toLowerCase().includes(query)) ||
      item.reason.toLowerCase().includes(query)
    );
  });

  renderActiveTable(filtered);
}

// ─── REPORT CSV DOWNLOADER ───────────────────────────────────────────────────
function downloadCsvReport() {
  if (!currentRunId) return;
  // Open direct download link in window
  window.open(`/report/${currentRunId}/download`, '_blank');
}

// ─── CHART GENERATION ────────────────────────────────────────────────────────
function renderChart(matched, conflicting, unmatchedUser, unmatchedExchange, flagged) {
  const ctx = document.getElementById('reconciliationChart').getContext('2d');
  
  if (reconciliationChart) {
    reconciliationChart.destroy();
  }

  // If no data is available
  if (matched === 0 && conflicting === 0 && unmatchedUser === 0 && unmatchedExchange === 0 && flagged === 0) {
    return;
  }

  reconciliationChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Matched', 'Conflicting', 'User Only', 'Exchange Only', 'Flagged Errors'],
      datasets: [{
        data: [matched, conflicting, unmatchedUser, unmatchedExchange, flagged],
        backgroundColor: [
          '#00e676', // Matched - Emerald Green
          '#ffc400', // Conflicting - Sunset Gold
          '#ff1744', // User Only - Crimson Red
          '#ff5722', // Exchange Only - Orange
          '#d500f9'  // Flagged Errors - Purple
        ],
        borderWidth: 1,
        borderColor: '#121623'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: false
        }
      },
      cutout: '75%'
    }
  });
}
