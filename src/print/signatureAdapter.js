'use strict';
// ============================================================
//  signatureAdapter.js
//  Single reader for all inspection signature schemas.
// ============================================================

(function (root) {

  function _firstString(values) {
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return '';
  }

  function _role(insp, role) {
    const sign = (insp && insp.sign) || {};
    const legacy = (insp && insp.signatures) || {};
    const cap = role.charAt(0).toUpperCase() + role.slice(1);
    const ref = _firstString([
      sign[role + 'SignatureUrl'],
      sign[role + 'SignatureDataUrl'],
      insp && insp[role + 'SignatureUrl'],
      insp && insp[role + 'SignatureDataUrl'],
      legacy[role],
      insp && insp[role + 'Signature']
    ]);
    return {
      role,
      name: _firstString([
        sign[role + 'Name'],
        insp && insp[role + 'Name'],
        role === 'staff' ? (insp && insp.inspectedBy) : '',
        role === 'owner' ? (insp && insp.ownerName) : ''
      ]),
      organization: _firstString([
        sign[role + 'Organization'],
        sign[role + 'Org'],
        insp && insp[role + 'Organization'],
        insp && insp[role + 'Org']
      ]),
      ref,
      url: ref,
      path: _firstString([
        sign[role + 'SignaturePath'],
        insp && insp[role + 'SignaturePath']
      ]),
      signedAt: _firstString([
        sign[role + 'SignedAt'],
        insp && insp[role + 'SignedAt'],
        sign[cap + 'SignedAt']
      ])
    };
  }

  function _witnesses(insp) {
    const sign = (insp && insp.sign) || {};
    const primary = Array.isArray(sign.witnesses) ? sign.witnesses : [];
    const legacy = Array.isArray(insp && insp.thirdPartySignatures) ? insp.thirdPartySignatures : [];
    return primary.concat(legacy).map((w, index) => {
      const ref = _firstString([
        w && w.signatureUrl,
        w && w.signatureDataUrl,
        w && w.url,
        w && w.dataUrl,
        w && w.signature
      ]);
      return {
        role: 'witness',
        index,
        name: _firstString([w && w.name, 'Witness ' + (index + 1)]),
        organization: _firstString([w && w.organization, w && w.org, w && w.company]),
        ref,
        url: ref,
        path: _firstString([w && w.signaturePath, w && w.path]),
        signedAt: _firstString([w && w.signedAt])
      };
    }).filter(w => w.ref || w.name);
  }

  function collect(insp) {
    const staff = _role(insp || {}, 'staff');
    const owner = _role(insp || {}, 'owner');
    const witnesses = _witnesses(insp || {});
    const all = [staff, owner].concat(witnesses);
    return {
      staff,
      owner,
      witnesses,
      all,
      values: all.map(s => s.ref).filter(Boolean)
    };
  }

  function values(insp) {
    return collect(insp).values;
  }

  root.InspectionSignatures = { collect, values };
})(typeof window !== 'undefined' ? window : globalThis);
