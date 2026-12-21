import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Clock, User, X, Pencil, Trash2, CheckCircle, AlertCircle, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/lib/i18n";
import type { AppointmentWithDetails, AppointmentStatus } from "@/types";
import { formatTime, formatDateLocalized, formatDuration, getDurationMinutes } from "./hooks/useDateUtils";

type AppointmentPopoverProps = {
  appointment: AppointmentWithDetails;
  onClose: () => void;
  onEdit: (scope?: "single" | "future") => void;
  onDelete: (scope?: "single" | "future") => void;
  onStatusChange: (status: AppointmentStatus) => void;
};

export function AppointmentPopover({
  appointment,
  onClose,
  onEdit,
  onDelete,
  onStatusChange,
}: AppointmentPopoverProps) {
  const { t, monthNames } = useTranslation();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showEditScope, setShowEditScope] = useState(false);
  const isRecurring = !!appointment.recurrenceGroupId;

  const start = new Date(appointment.startUtc);
  const end = new Date(appointment.endUtc);
  const duration = getDurationMinutes(start, end);

  const statusConfig = {
    confirmed: {
      label: t("appointment.confirmed"),
      icon: CheckCircle,
      className: "text-status-confirmed",
    },
    hold: {
      label: t("appointment.hold"),
      icon: AlertCircle,
      className: "text-status-hold",
    },
    cancelled: {
      label: t("appointment.cancelled"),
      icon: X,
      className: "text-status-cancelled",
    },
  }[appointment.status];

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] overflow-y-auto p-5 pt-3 pb-safe md:max-w-md md:p-6"
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pb-3 md:hidden">
          <div className="h-1 w-10 rounded-full bg-border" />
        </div>

        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <DialogTitle className="text-xl font-semibold tracking-tight">{appointment.service.name}</DialogTitle>
            <div className={cn("mt-1.5 flex items-center gap-1.5 text-sm", statusConfig.className)}>
              <statusConfig.icon className="h-4 w-4" />
              <span>{statusConfig.label}</span>
            </div>
            {isRecurring && (
              <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <Repeat className="h-3 w-3" />
                <span>{t("appointment.repeat")}</span>
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="h-9 w-9 -mr-1 -mt-1"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="flex items-center gap-3 text-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted/60">
              <User className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
              <div className="font-medium">{appointment.client.fullName}</div>
              {appointment.client.phone && (
                <div className="text-muted-foreground">{appointment.client.phone}</div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted/60">
              <Clock className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
              <div className="font-medium">
                {formatTime(start)} - {formatTime(end)}
              </div>
              <div className="text-muted-foreground">
                {formatDateLocalized(start, monthNames)} · {formatDuration(duration)}
              </div>
            </div>
          </div>

          {appointment.notes && (
            <div className="rounded-xl bg-muted/40 p-3.5 text-sm">
              <div className="text-xs font-medium text-muted-foreground mb-1">{t("appointment.notes")}</div>
              <div>{appointment.notes}</div>
            </div>
          )}
        </div>

        {appointment.status !== "cancelled" && (
          <div className="mt-5 grid grid-cols-2 md:flex md:flex-wrap gap-2">
            {appointment.status === "hold" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onStatusChange("confirmed")}
                className="h-10 md:h-9"
              >
                <CheckCircle className="h-4 w-4" />
                {t("common.confirm")}
              </Button>
            )}
            {appointment.status === "confirmed" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onStatusChange("hold")}
                className="h-10 md:h-9"
              >
                <AlertCircle className="h-4 w-4" />
                {t("appointment.hold")}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => {
              if (isRecurring) setShowEditScope(true);
              else onEdit();
            }} className="h-10 md:h-9">
              <Pencil className="h-4 w-4" />
              {t("common.edit")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onStatusChange("cancelled")}
              className="h-10 md:h-9 text-status-cancelled hover:text-status-cancelled"
            >
              <X className="h-4 w-4" />
              {t("common.cancel")}
            </Button>
          </div>
        )}

        {/* Edit scope dialog for recurring */}
        {showEditScope && (
          <div className="mt-4 border-t border-border/50 pt-4 space-y-3">
            <p className="text-sm font-medium">{t("appointment.editRecurringTitle")}</p>
            <div className="flex flex-col gap-2">
              <Button variant="outline" size="sm" onClick={() => onEdit("single")} className="h-10 md:h-9 justify-start">
                {t("appointment.editSingle")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => onEdit("future")} className="h-10 md:h-9 justify-start">
                {t("appointment.editFuture")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowEditScope(false)} className="h-10 md:h-9">
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        )}

        {/* Delete section */}
        {!showEditScope && (
          <div className="mt-4 border-t border-border/50 pt-4">
            {showDeleteConfirm ? (
              <div className="space-y-3">
                {isRecurring ? (
                  <>
                    <p className="text-sm font-medium">{t("appointment.deleteRecurringTitle")}</p>
                    <div className="flex flex-col gap-2">
                      <Button variant="destructive" size="sm" onClick={() => onDelete("single")} className="h-10 md:h-9 justify-start">
                        <Trash2 className="h-4 w-4" />
                        {t("appointment.deleteSingle")}
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => onDelete("future")} className="h-10 md:h-9 justify-start">
                        <Trash2 className="h-4 w-4" />
                        {t("appointment.deleteFuture")}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setShowDeleteConfirm(false)} className="h-10 md:h-9">
                        {t("common.cancel")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium">
                      {t("appointment.deleteConfirmName", { name: appointment.client.fullName })}
                    </p>
                    <p className="text-xs text-muted-foreground">{t("appointment.deleteWarning")}</p>
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setShowDeleteConfirm(false)} className="h-10 md:h-9">
                        {t("common.cancel")}
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => onDelete()} className="h-10 md:h-9">
                        <Trash2 className="h-4 w-4" />
                        {t("common.delete")}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="text-destructive hover:text-destructive h-10 md:h-9"
                >
                  <Trash2 className="h-4 w-4" />
                  {t("common.delete")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
