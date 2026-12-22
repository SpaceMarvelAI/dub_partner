export const HUBSPOT_OBJECT_TYPE_IDS = [
  "0-1", // contact
  "0-3", // deal
] as const;

export const HUBSPOT_DEFAULT_SETTINGS = {
  leadTriggerEvent: "dealCreated",
  closedWonDealStageId: "closedwon",
};

export const LEAD_TRIGGER_EVENT_OPTIONS = [
  "lifecycleStageReached",
  "dealCreated",
] as const;

export const HUBSPOT_DUB_CONTACT_PROPERTIES = [
  {
    label: "SpaceMarvel Click ID",
    name: "dub_id",
    type: "string",
    fieldType: "text",
    groupName: "contactinformation",
    formField: true, // Allow the property to be used in a HubSpot form.
  },
  {
    label: "SpaceMarvel Link",
    name: "dub_link",
    type: "string",
    fieldType: "text",
    groupName: "contactinformation",
  },
  {
    label: "SpaceMarvel Partner Email",
    name: "dub_partner_email",
    type: "string",
    fieldType: "text",
    groupName: "contactinformation",
  },
];
