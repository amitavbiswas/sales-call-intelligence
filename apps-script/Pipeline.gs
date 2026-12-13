function updatePipelineData() {
  // ========== SOURCE SPREADSHEET (from where data will be pulled) ==========
  const SOURCE_SPREADSHEET_ID = "YOUR_GOOGLE_FILE_ID";
  const sourceSS = SpreadsheetApp.openById(SOURCE_SPREADSHEET_ID);
  
  // Try to find the correct source sheet
  const possibleNames = [
    "Projection vs Sales V2",
    "Projection vs Sales v2",
    "Projection vs Sales",
    "Projection vs Sales V2 ",
    "Projection vs Sales  V2"
  ];
  
  let sourceSheet = null;
  for (let name of possibleNames) {
    sourceSheet = sourceSS.getSheetByName(name);
    if (sourceSheet) break;
  }
  
  if (!sourceSheet) {
    console.log("❌ Source sheet not found in Projection spreadsheet");
    return;
  }
  
  console.log("✅ Source sheet found: " + sourceSheet.getName());

  // ========== TARGET SPREADSHEET (current sheet where script is running) ==========
  const targetSS = SpreadsheetApp.getActiveSpreadsheet();   // <-- This is SMI_Dashboard
  const targetSheetName = "pipeline data";
  
  let targetSheet = targetSS.getSheetByName(targetSheetName);
  
  if (!targetSheet) {
    targetSheet = targetSS.insertSheet(targetSheetName);
    console.log("✅ Created 'pipeline data' sheet in current spreadsheet");
  } else {
    targetSheet.clear();
    console.log("✅ Cleared existing 'pipeline data' sheet");
  }

  // ========== Date Range: Last 15 days (excluding today) ==========
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const endDate = new Date(today);
  endDate.setDate(today.getDate() - 1);          // Yesterday
  
  const startDate = new Date(today);
  startDate.setDate(today.getDate() - 15);       // 15 days ago

  // ========== Read + Filter Data ==========
  const lastRow = sourceSheet.getLastRow();
  const lastCol = sourceSheet.getLastColumn();
  
  if (lastRow < 2) {
    console.log("No data in source sheet");
    return;
  }
  
  const data = sourceSheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = data[0];
  const filtered = [];
  
  for (let i = 1; i < data.length; i++) {
    const cell = data[i][0];
    if (!cell) continue;
    
    let projDate = (cell instanceof Date) ? new Date(cell) : new Date(cell);
    if (isNaN(projDate.getTime())) continue;
    
    projDate.setHours(0, 0, 0, 0);
    
    if (projDate >= startDate && projDate <= endDate) {
      filtered.push(data[i]);
    }
  }

  // ========== Write to current spreadsheet ==========
  targetSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  
  if (filtered.length > 0) {
    targetSheet.getRange(2, 1, filtered.length, headers.length).setValues(filtered);
    targetSheet.setFrozenRows(1);
  } else {
    targetSheet.getRange(2, 1).setValue("No data found for last 15 days (till yesterday)");
  }
  
  // Move the sheet to first position
  targetSS.setActiveSheet(targetSheet);
  targetSS.moveActiveSheet(1);
  
  console.log(`✅ Done! ${filtered.length} rows written to current spreadsheet.`);
  console.log(`Date range: ${startDate.toDateString()} → ${endDate.toDateString()}`);
}