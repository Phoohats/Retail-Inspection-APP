# Architecture Overview

## Runtime Architecture

```text
Root HTML pages
  -> src/config/firebase.js
  -> src/data/firestore.js
  -> src/data/storage.js
  -> src/data/checklist-template.js
  -> Firebase Auth / Firestore / Storage
  -> Cloud Functions for trusted transitions
```

## Data Ownership

`units` is the source of truth for unit master data.

`inspections` is the source of truth for inspection records and checklist item snapshots.

`defects` is the queryable punch-list projection of failed inspection items.

`auditLogs` is immutable history for manager/admin actions.

## Client vs Server Responsibility

Client may:

- edit draft inspections
- autosave draft inspections
- upload inspection evidence
- update normal defect progress

Cloud Functions must:

- submit inspection
- sign off inspection
- override result
- waive defect
- archive unit
- unlock inspection
- write audit logs

## Current Transitional State

Some compatibility aliases still exist so old UI code continues to run:

```text
getRooms -> getUnits
saveRoom -> saveUnit
deleteRoom -> archiveUnit
updateRoomStatus -> updateUnitStatus
watchRooms -> watchUnits
```

These aliases should remain until `index.html` and `dashboard.html` are fully migrated to unit naming.
