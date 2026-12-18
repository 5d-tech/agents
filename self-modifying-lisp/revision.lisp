;;; A seed that replaces its own turn function and saves a conversation in an SBCL core.
(in-package :cl-user)

(defvar *items* (make-array 0 :adjustable t :fill-pointer 0))
(defvar *session-id* nil)
(defvar *portal-journal* nil)

(defun answer (input)
  "Add the first turn's input to the queue."
  (vector-push-extend input *items*)
  (format nil "queued ~A" input))

(defun revise ()
  "Install a new turn function whose lexical counter and queue survive the dump."
  (let ((uses 0))
    (setf (symbol-function 'answer)
          (lambda (input)
            (format nil "revision 2 / ~D: ~A / first item ~A"
                    (incf uses) input (aref *items* 0))))))

(defun send-line (text)
  "Write one line of the private probe protocol to the driver."
  (write-line text)
  (finish-output))

(defun capture-revision ()
  "Handle one prompt, then capture the settled Portal journal and the revised program."
  (send-line (answer (read-line)))
  (setf *session-id* (read-line)
        *portal-journal* (read-line))
  (revise)
  (sb-ext:save-lisp-and-die (sb-ext:posix-getenv "PROBE_CORE")))

(defun resume-revision ()
  "Restore the driver's private Portal session and handle its next prompt."
  (send-line *session-id*)
  (send-line *portal-journal*)
  (send-line (answer (read-line))))

(defun interactive-turn ()
  "Run one complete TUI turn and save the revised heap with its durable Portal log."
  (let* ((session (read-line))
         (length (parse-integer (read-line)))
         (input (make-string length)))
    (unless (= (read-sequence input *standard-input*) length)
      (error "Incomplete turn input"))
    (read-line)
    (let ((reply (answer input)))
      (send-line (write-to-string (1+ (count #\Newline reply))))
      (send-line reply))
    (unless *session-id* (revise))
    (setf *session-id* session
          *portal-journal* (read-line))
    (sb-ext:save-lisp-and-die (sb-ext:posix-getenv "PROBE_CORE"))))
