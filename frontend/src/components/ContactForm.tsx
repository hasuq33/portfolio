"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import gsap from "gsap";

type FormValues = {
  name: string;
  email: string;
  phone: string;
  message: string;
};

export const ContactForm = () => {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string }>();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>();

  const onSubmit = async (data: FormValues) => {
    setNotice(undefined);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_BACKEND_URL ?? ""}/crm/inquiries`, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = await response.json().catch(() => null) as {
        received?: boolean;
        errors?: Array<{ field?: keyof FormValues; message?: string }>;
      } | null;
      if (!response.ok || !body?.received) {
        for (const error of body?.errors ?? []) {
          if (error.field && error.message && ["name", "email", "phone", "message"].includes(error.field))
            setError(error.field, { message: error.message });
        }
        setNotice({ ok: false, message: response.status === 429
          ? "Too many submissions. Please try again in a minute."
          : response.status === 400 ? "Please check the information below and try again."
            : "Your message could not be sent. Please try again shortly." });
        return;
      }
      reset();
      setNotice({ ok: true, message: "Thank you. Your enquiry has been received." });
    } catch {
      setNotice({ ok: false, message: "Your message could not be sent. Please try again shortly." });
    }
  };

  useEffect(() => {
    if (formRef.current) {
      gsap.fromTo(
        formRef.current.children,
        { opacity: 0, y: 25 },
        {
          opacity: 1,
          y: 0,
          duration: 0.7,
          stagger: 0.12,
          ease: "power3.out",
        }
      );
    }
  }, []);

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit(onSubmit)}
      className="space-y-8"
    >
      {/* INPUT GROUP */}
      {[
        { id: "name", label: "Full Name", type: "text", required: true },
        {
          id: "email",
          label: "Email Address",
          type: "email",
          required: true,
        },
        { id: "phone", label: "Phone Number", type: "tel", required: false },
      ].map((field) => (
        <div key={field.id} className="relative w-full">
          <input
            {...register(field.id as keyof FormValues, {
              required: field.required
                ? `${field.label} is required`
                : false,
            })}
            type={field.type}
            id={`enquiry-${field.id}`}
            maxLength={field.id === "name" ? 160 : field.id === "email" ? 254 : 50}
            aria-invalid={Boolean(errors[field.id as keyof FormValues])}
            placeholder=" "
            className="
              w-full px-4 py-4 bg-white/10 dark:bg-black/10 
              border border-white-300 dark:border-gray-700 backdrop-blur-xl
              rounded-xl text-gray-900 dark:text-white
              focus:outline-none focus:ring-2 focus:ring-blue-500
              peer transition-all placeholder-transparent
            "
          />
          <label
            htmlFor={`enquiry-${field.id}`}
            className="
              absolute left-1 scale-75 peer-placeholder-shown:scale-100 peer-focus:scale-75 -top-[0.8rem] px-2 origin-left peer-placeholder-shown:top-2 peer-focus:-top-[0.8rem] peer-focus:text-blue-500 text-body transition-all pointer-events-none 
              dark:bg-gray-800/20 bg-white
            "
          >
            {field.label}
          </label>
          {errors[field.id as keyof FormValues] && (
            <p className="text-red-500 text-xs mt-2">
              {String(errors[field.id as keyof FormValues]?.message)}
            </p>
          )}
        </div>
      ))}

      {/* MESSAGE */}
      <div className="relative">
        <textarea
          {...register("message", { required: "Message is required" })}
          rows={5}
          id="enquiry-message"
          maxLength={5000}
          aria-invalid={Boolean(errors.message)}
          placeholder=" "
          className="
            w-full px-4 py-4 bg-white/10 dark:bg-black/10 
            border border-white-300 dark:border-gray-700
            text-gray-900 dark:text-white rounded-xl
            focus:outline-none focus:ring-2 focus:ring-blue-500 
            resize-none backdrop-blur-xl peer
            placeholder-transparent transition-all
          "
        ></textarea>
        <label
          htmlFor="enquiry-message"
          className="
            absolute left-1 scale-75 peer-placeholder-shown:scale-100 peer-focus:scale-75 -top-[0.8rem] px-2 origin-left peer-placeholder-shown:top-2 peer-focus:-top-[0.8rem] peer-focus:text-blue-500 text-body transition-all pointer-events-none 
              dark:bg-gray-800/20 bg-white
          "
        >
          Message
        </label>
        {errors.message && (
          <p className="text-red-500 text-xs mt-2">
            {errors.message.message}
          </p>
        )}
      </div>

      {/* BUTTON */}
      <button
        type="submit"
        disabled={isSubmitting}
        className="
          w-full py-3 rounded-xl font-semibold text-white 
          bg-blue-600 hover:bg-blue-700 active:scale-95 
          shadow-lg shadow-blue-500/30 transition-all cursor-pointer disabled:opacity-60
        "
      >
        {isSubmitting ? "Sending…" : "Send Message 🚀"}
      </button>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "text-sm" : "text-sm text-red-600 dark:text-red-400"}>{notice.message}</p>}
    </form>
  );
};
