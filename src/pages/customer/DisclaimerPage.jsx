import React from 'react';
import LegalPolicyView from '../../components/legal/LegalPolicyView';

export default function DisclaimerPage() {
  return (
    <LegalPolicyView
      policyKey="disclaimer"
      highlightCallout="Visa decisions are made solely by the relevant embassy, immigration authority or government department. NimuFly does not guarantee visa approval."
    />
  );
}
