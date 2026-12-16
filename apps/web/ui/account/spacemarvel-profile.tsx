"use client";

import { Button, Input } from "@dub/ui";
import { fetcher } from "@dub/utils";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";

type SpaceMarvelUser = {
  provider?: string | null;
  phone?: string | null;
  address?: string | null;
  bio?: string | null;
  employer?: string | null;
  profileSlug?: string | null;
  githubTopLanguages?: unknown;
  githubCompany?: string | null;
  githubLocation?: string | null;
};

type EditableField = "phone" | "address" | "bio" | "employer";

type EditableValues = Record<EditableField, string>;

const EMPTY_VALUES: EditableValues = {
  phone: "",
  address: "",
  bio: "",
  employer: "",
};

const EDITABLE_FIELDS: {
  name: EditableField;
  label: string;
  placeholder: string;
  maxLength: number;
  multiline?: boolean;
}[] = [
  {
    name: "phone",
    label: "Phone",
    placeholder: "+91 98765 43210",
    maxLength: 64,
  },
  {
    name: "address",
    label: "Address",
    placeholder: "Street, city, country",
    maxLength: 256,
  },
  {
    name: "employer",
    label: "Employer",
    placeholder: "SpaceMarvel",
    maxLength: 200,
  },
  {
    name: "bio",
    label: "Bio",
    placeholder: "A short introduction",
    maxLength: 2000,
    multiline: true,
  },
];

// The dashboard owns the permanent profile address; /u/<slug> is its public
// shape (same convention as ChatPlatform's profile links).
const SPACEMARVEL_PROFILE_BASE_URL = "https://spacemarvel.ai/u";

export function SpaceMarvelProfile() {
  const { data, mutate } = useSWR<SpaceMarvelUser>("/api/user", fetcher);
  const [values, setValues] = useState<EditableValues>(EMPTY_VALUES);
  const [initialValues, setInitialValues] =
    useState<EditableValues>(EMPTY_VALUES);
  const [saving, setSaving] = useState<EditableField | null>(null);

  useEffect(() => {
    if (!data) {
      return;
    }

    const next: EditableValues = {
      phone: data.phone ?? "",
      address: data.address ?? "",
      bio: data.bio ?? "",
      employer: data.employer ?? "",
    };

    setValues(next);
    setInitialValues(next);
  }, [data]);

  // Only SpaceMarvel SSO accounts have a dashboard profile to mirror.
  if (!data || data.provider !== "spacemarvel") {
    return null;
  }

  const save = async (field: EditableField) => {
    setSaving(field);

    try {
      const response = await fetch("/api/user", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [field]: values[field] }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Failed to save your profile.");
      }

      await mutate();
      setInitialValues((current) => ({ ...current, [field]: values[field] }));
      toast.success("Profile updated");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save your profile.",
      );
    } finally {
      setSaving(null);
    }
  };

  const languages = Array.isArray(data.githubTopLanguages)
    ? data.githubTopLanguages.filter(
        (language): language is string => typeof language === "string",
      )
    : [];

  const hasReadOnly =
    Boolean(data.githubCompany) ||
    Boolean(data.githubLocation) ||
    languages.length > 0 ||
    Boolean(data.profileSlug);

  return (
    <section className="rounded-xl border border-neutral-200 bg-white">
      <div className="flex flex-col space-y-1 border-b border-neutral-200 p-6">
        <h2 className="text-base font-semibold">SpaceMarvel profile</h2>
        <p className="text-sm text-neutral-500">
          Mirrored from your SpaceMarvel Dashboard account. Edits are saved here
          and pushed to the Dashboard.
        </p>
      </div>

      <div className="grid gap-6 p-6">
        {EDITABLE_FIELDS.map((field) => (
          <div key={field.name} className="grid gap-2">
            <label
              htmlFor={`spacemarvel-${field.name}`}
              className="text-sm font-medium text-neutral-800"
            >
              {field.label}
            </label>
            <div className="flex max-w-xl items-start gap-3">
              {field.multiline ? (
                <textarea
                  id={`spacemarvel-${field.name}`}
                  value={values[field.name]}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  rows={3}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [field.name]: event.target.value,
                    }))
                  }
                  className="w-full rounded-md border border-neutral-300 text-neutral-900 placeholder-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-neutral-500 sm:text-sm"
                />
              ) : (
                <Input
                  id={`spacemarvel-${field.name}`}
                  value={values[field.name]}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [field.name]: event.target.value,
                    }))
                  }
                />
              )}
              <Button
                type="button"
                variant="secondary"
                text="Save"
                className="h-9 w-fit shrink-0"
                loading={saving === field.name}
                disabled={
                  saving !== null ||
                  values[field.name] === initialValues[field.name]
                }
                onClick={() => save(field.name)}
              />
            </div>
          </div>
        ))}
      </div>

      {hasReadOnly && (
        <div className="grid gap-3 border-t border-neutral-200 p-6 text-sm">
          <h3 className="font-medium text-neutral-800">From the Dashboard</h3>
          {data.githubCompany && (
            <ReadOnlyRow label="Company" value={data.githubCompany} />
          )}
          {data.githubLocation && (
            <ReadOnlyRow label="Location" value={data.githubLocation} />
          )}
          {languages.length > 0 && (
            <ReadOnlyRow label="Top languages" value={languages.join(", ")} />
          )}
          {data.profileSlug && (
            <div className="flex gap-2">
              <span className="w-36 shrink-0 text-neutral-500">
                Public profile
              </span>
              <a
                href={`${SPACEMARVEL_PROFILE_BASE_URL}/${data.profileSlug}`}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 underline underline-offset-2"
              >
                {data.profileSlug}
              </a>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="w-36 shrink-0 text-neutral-500">{label}</span>
      <span className="text-neutral-800">{value}</span>
    </div>
  );
}
