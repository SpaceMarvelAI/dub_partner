import { mutatePrefix } from "@/lib/swr/mutate";
import { useApiMutation } from "@/lib/swr/use-api-mutation";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { GroupProps } from "@/lib/types";
import { createGroupSchema } from "@/lib/zod/schemas/groups";
import { getResourceColorData } from "@/ui/colors";
import {
  PartnerMultiSelect,
  PickedPartner,
} from "@/ui/partners/partner-multi-select";
import { X } from "@/ui/shared/icons";
import { Button, Modal } from "@dub/ui";
import { cn, getPrettyUrl, PARTNERS_DOMAIN } from "@dub/utils";
import slugify from "@sindresorhus/slugify";
import { useRouter } from "next/navigation";
import { Dispatch, SetStateAction, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod/v4";

interface CreateGroupModalProps {
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}

type FormData = z.input<typeof createGroupSchema>;

const COLORS = [
  "gray",
  "purple",
  "brown",
  "green",
  "blue",
  "red",
  "yellow",
] as const;

const START_FROM = [
  {
    copy: true,
    title: "Copy Default group",
    description: "Same rewards, discount and link settings",
  },
  {
    copy: false,
    title: "Start from scratch",
    description: "Set up rewards after creating the group",
  },
];

const labelClassName = "block text-sm font-semibold text-neutral-900";
const inputClassName =
  "block w-full border-neutral-300 px-3 py-2.5 text-sm text-neutral-900 placeholder-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-neutral-500";

function CreateGroupModalContent({ setIsOpen }: CreateGroupModalProps) {
  const router = useRouter();
  const { slug } = useWorkspace();
  const { program } = useProgram();
  const { makeRequest: createGroup, isSubmitting } =
    useApiMutation<GroupProps>();
  const { makeRequest: movePartners, isSubmitting: isMoving } =
    useApiMutation();
  const [partners, setPartners] = useState<PickedPartner[]>([]);

  const { register, handleSubmit, setValue, control } = useForm<FormData>({
    defaultValues: { color: "blue", copyDefaultRewards: true },
  });

  const onSubmit = async (data: FormData) => {
    await createGroup("/api/groups", {
      method: "POST",
      body: data,
      onSuccess: async (group) => {
        if (partners.length) {
          // the group exists by now; a failed move shows its own error
          await movePartners(`/api/groups/${group.id}/partners`, {
            method: "POST",
            body: { partnerIds: partners.map((p) => p.id) },
          });
        }
        await Promise.all([
          mutatePrefix("/api/groups"),
          mutatePrefix("/api/partners"),
        ]);
        setIsOpen(false);
        toast.success(`Group ${data.name} created successfully`);
        router.push(`/${slug}/program/groups/${group.slug}/overview`);
      },
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <div className="relative px-8 pt-7">
        <h2 className="text-xl font-semibold text-neutral-900">Create group</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Give a set of partners their own rewards, discount and links.
        </p>
        <button
          type="button"
          aria-label="Close"
          onClick={() => setIsOpen(false)}
          className="absolute right-7 top-7 rounded-md p-1 text-neutral-500 hover:bg-neutral-100"
        >
          <X className="size-5" />
        </button>
      </div>

      <div className="space-y-5 px-8 py-6">
        <div>
          <label htmlFor="name" className={labelClassName}>
            Group name
          </label>
          <input
            id="name"
            type="text"
            autoFocus
            placeholder="Newsletter writers"
            className={cn(inputClassName, "mt-2 rounded-lg")}
            {...register("name", {
              required: true,
              onChange: (e) => setValue("slug", slugify(e.target.value)),
            })}
          />
        </div>

        <div>
          <span className={labelClassName}>Color</span>
          <Controller
            control={control}
            name="color"
            render={({ field }) => (
              <div className="mt-2 flex gap-3">
                {COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    aria-pressed={field.value === color}
                    onClick={() => field.onChange(color)}
                    className={cn(
                      "size-7 rounded-full ring-offset-2",
                      getResourceColorData(color)?.groupVariants,
                      field.value === color && "ring-2 ring-neutral-900",
                    )}
                  />
                ))}
              </div>
            )}
          />
        </div>

        <div>
          <label htmlFor="slug" className={labelClassName}>
            Slug
          </label>
          <div className="mt-2 flex">
            <span className="flex max-w-[55%] items-center truncate rounded-l-lg border border-r-0 border-neutral-300 bg-neutral-100 px-3 text-sm text-neutral-500">
              {getPrettyUrl(`${PARTNERS_DOMAIN}/${program?.slug ?? ""}`)}/
            </span>
            <input
              id="slug"
              type="text"
              placeholder="newsletters"
              className={cn(inputClassName, "min-w-0 rounded-r-lg border")}
              {...register("slug", { required: true })}
            />
          </div>
          <p className="mt-1.5 text-xs text-neutral-500">
            Partners can apply to this group directly from this page.
          </p>
        </div>

        <div>
          <span className={labelClassName}>Start from</span>
          <Controller
            control={control}
            name="copyDefaultRewards"
            render={({ field }) => (
              <div className="mt-2 space-y-2">
                {START_FROM.map((option) => (
                  <label
                    key={option.title}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5",
                      field.value === option.copy
                        ? "border-neutral-900 ring-1 ring-neutral-900"
                        : "border-neutral-200",
                    )}
                  >
                    <input
                      type="radio"
                      checked={field.value === option.copy}
                      onChange={() => field.onChange(option.copy)}
                      className="size-5 border-neutral-300 text-neutral-900 focus:ring-neutral-500"
                    />
                    <span>
                      <span className={labelClassName}>{option.title}</span>
                      <span className="block text-xs text-neutral-500">
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          />
        </div>

        <div>
          <span className={labelClassName}>
            Move partners{" "}
            <span className="ml-1 font-normal text-neutral-400">Optional</span>
          </span>
          <div className="mt-2">
            <PartnerMultiSelect selected={partners} onChange={setPartners} />
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2 border-t border-neutral-200 px-8 py-4">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setIsOpen(false)}
          text="Cancel"
          className="h-9 w-fit px-6"
          disabled={isSubmitting || isMoving}
        />
        <Button
          type="submit"
          variant="primary"
          text="Create group"
          className="h-9 w-fit"
          loading={isSubmitting || isMoving}
        />
      </div>
    </form>
  );
}

export function CreateGroupModal({
  isOpen,
  setIsOpen,
}: CreateGroupModalProps & {
  isOpen: boolean;
}) {
  return (
    <Modal
      showModal={isOpen}
      setShowModal={setIsOpen}
      className="max-h-[95dvh] max-w-[594px]"
    >
      <CreateGroupModalContent setIsOpen={setIsOpen} />
    </Modal>
  );
}

export function useCreateGroupModal(
  props: Omit<CreateGroupModalProps, "setIsOpen">,
) {
  const [isOpen, setIsOpen] = useState(false);

  return {
    createGroupModal: (
      <CreateGroupModal setIsOpen={setIsOpen} isOpen={isOpen} {...props} />
    ),
    setIsOpen,
  };
}
