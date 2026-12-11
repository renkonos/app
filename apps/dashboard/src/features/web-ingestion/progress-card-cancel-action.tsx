import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
} from "@renkonos/ui";

type ProgressCardCancelActionProps = {
  canceling?: boolean;
  onCancel: () => void;
};

export const ProgressCardCancelAction = ({
  canceling,
  onCancel,
}: ProgressCardCancelActionProps) => (
  <div className="flex justify-end">
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="destructive" size="sm" />}>
        {canceling ? "Canceling..." : "Cancel job"}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel ingestion job?</AlertDialogTitle>
          <AlertDialogDescription>
            This stops queue processing for this request. If the worker already
            wrote partial data, the job will still be marked canceled.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={canceling}>
            Keep running
          </AlertDialogCancel>
          <AlertDialogAction onClick={onCancel} disabled={canceling}>
            {canceling ? "Canceling..." : "Cancel job"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
);
