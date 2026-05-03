# Retail Inspection App - Core Schema v3.1

Status: Core development baseline  
Backend target: Firebase Auth, Firestore, Storage, Cloud Functions  
Frontend target: Web App / PWA  
Current implementation mode: localStorage fallback plus Firebase-ready data layer

## Architecture

```text
Frontend / PWA
  -> Firebase Authentication
  -> Firestore Database
  -> Firebase Storage
  -> Cloud Functions
  -> Dashboard / PDF / Export
```

## Core Collections

```text
projects
units
units/{unitId}/pii/owner
inspections
defects
checklistTemplates
checklistTemplates/{templateId}/versions
photos optional derived index
auditLogs
users
projectMembers
config
```

## Access Model

Roles are stored in Firebase Auth custom claims:

```text
admin > manager > inspector > viewer
```

Project-level access should be represented by:

```text
projectMembers/{projectId_uid}
```

Client rules:

- Viewer: read only, no PII, no write.
- Inspector: create and edit draft inspections, upload inspection evidence, update normal defect progress.
- Manager: inspector rights plus PII read, sign-off, override, waive, archive through Cloud Functions.
- Admin: full access plus unlock and template management.

Sensitive actions must go through Cloud Functions:

```text
cloudFn_submitInspection
cloudFn_signOffInspection
cloudFn_overrideResult
cloudFn_waiveDefect
cloudFn_archiveUnit
cloudFn_unlockInspection
```

## projects/{projectId}

```js
{
  name,
  code,
  type: "condo" | "retail" | "house" | "mixed",
  defaultTemplateId,
  address,
  isActive,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt
}
```

## units/{unitId}

```js
{
  projectId,
  projectName,
  unitNumber,
  building,
  floor,
  type: "Studio" | "1BR" | "2BR" | "3BR" | "Shop" | "Other",
  contractNumber,
  scheduledDate,
  currentRound,
  latestInspectionId,
  status: "pending" | "in_progress" | "pass" | "conditional_pass" | "fail",
  isArchived,
  archivedAt,
  archivedBy,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt
}
```

Hard delete is not allowed. Use soft archive only.

## units/{unitId}/pii/owner

```js
{
  ownerName,
  ownerPhone,
  ownerEmail,
  nationalId,
  updatedBy,
  updatedAt
}
```

PII access is manager/admin only. Owner phone, email, and national ID must not be copied into inspections.

## inspections/{inspectionId}

```js
{
  unitId,
  projectId,

  templateId,
  templateVersionId,

  round,
  handoverStage: "before" | "after",
  inspectionType: "initial" | "follow_up" | "final",

  workflowStatus: "draft" | "submitted" | "signed",
  isFinal,
  lockedAt,
  lockedBy,

  inspectedBy,
  inspectedByUid,
  appointmentAt,
  inspectedAt,

  overallResult: "pending" | "pass" | "conditional_pass" | "fail",
  overallResultSource: "computed" | "manager_override",

  totalItems,
  passCount,
  failCount,
  naCount,
  criticalFailCount,
  majorFailCount,
  minorFailCount,

  electricStart,
  waterStart,
  notes,

  items: [
    {
      id,
      category,
      name,
      result: "pending" | "pass" | "fail" | "na",
      severity: "minor" | "major" | "critical" | null,
      note,
      linkedDefectId,
      lockedFromPreviousRound,
      photos: [
        {
          photoId,
          photoType: "inspection" | "defect_before" | "defect_after" | "meter" | "general" | "signature",
          storagePath,
          downloadUrl,
          downloadUrlUpdatedAt,
          name,
          sizeBytes,
          addedAt,
          addedBy
        }
      ]
    }
  ],

  sign: {
    staffName,
    staffId,
    staffSignedAt,
    ownerName,
    ownerSignedAt,
    ownerAcceptedResult,
    ownerAcceptedDefectIds,
    ownerSignaturePath,
    signedDeviceInfo: {
      userAgent,
      platform,
      screenWidth,
      screenHeight
    },
    signedIpHash
  },

  submittedBy,
  submittedAt,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt
}
```

Rules:

- Draft may be edited.
- Submitted records cannot change trusted result directly from client.
- Signed records are locked.
- Unlock only through `cloudFn_unlockInspection`.
- `handoverStage` belongs to inspection, not unit.

## defects/{defectId}

```js
{
  unitId,
  projectId,
  inspectionId,
  round,

  itemId,
  category,
  name,
  severity: "minor" | "major" | "critical",
  status: "open" | "in_fix" | "fixed" | "verified" | "waived",

  description,
  assignedTo,
  dueDate,
  fixNotes,

  verifiedBy,
  verifiedAt,
  waivedBy,
  waivedAt,
  waivedReason,

  photos,

  isArchived,
  archivedBy,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt
}
```

## checklistTemplates/{templateId}

```js
{
  name,
  description,
  projectType,
  latestVersionId,
  latestVersion,
  isActive,
  isDefault,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt
}
```

## checklistTemplates/{templateId}/versions/{versionId}

```js
{
  version,
  label,
  categories: [
    {
      id,
      name,
      icon,
      order,
      items: [
        {
          id,
          name,
          defaultSeverity,
          isOptional,
          order
        }
      ]
    }
  ],
  createdBy,
  createdAt
}
```

Version docs are immutable. Active version is the parent `latestVersionId` pointer.

## Photo Storage Paths

```text
Inspection item photo:
inspections/{projectId}/{unitId}/{inspectionId}/{itemId}/{photoId}.jpg

General inspection photo:
inspections/{projectId}/{unitId}/{inspectionId}/general/{photoId}.jpg

Defect photo:
defects/{projectId}/{unitId}/{defectId}/{photoId}.jpg

Signature:
signatures/{projectId}/{unitId}/{inspectionId}/owner_{photoId}.png
```

`storagePath` is source of truth. `downloadUrl` is cache only.

## Result Computation

Submit is blocked if any item is pending.

```text
Any critical fail -> fail
Any major fail -> fail
Only minor fails -> conditional_pass
All pass/na -> pass
```

Manager override must use `cloudFn_overrideResult` and write an audit log.

## Cloud Function Transaction Boundaries

### cloudFn_submitInspection

Must:

- Validate caller role and project access.
- Validate draft state.
- Validate all items reviewed.
- Compute counts and result server-side.
- Create defect documents for failed items.
- Write `linkedDefectId` into inspection items.
- Update unit status/currentRound/latestInspectionId.

### cloudFn_signOffInspection

Must:

- Validate submitted state.
- Read owner PII and snapshot ownerName only.
- Store signature path, accepted result, accepted defects, device info, and signedIpHash.
- Set `workflowStatus = signed`, `isFinal = true`, `lockedAt`, `lockedBy`.

### Other Sensitive Functions

```text
cloudFn_overrideResult
cloudFn_waiveDefect
cloudFn_archiveUnit
cloudFn_unlockInspection
```

Each must write `auditLogs` and target document changes in one transaction.
