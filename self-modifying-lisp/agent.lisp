;;; The running agent. The selected function, its source and application data live in the saved heap.
(in-package :cl-user)

(defvar *handler-source* "(lambda (input) (model-reply input))")
(defvar *agent-handler* nil)
(defvar *memory* (make-hash-table :test #'equal))
(defvar *trial* nil)
(defvar *local-tools* (make-hash-table :test #'equal))
(defvar *in-tool* nil)
(defvar *effect-output* nil)
(defstruct local-tool description source function)

(defun frame-out (value)
  "Write a possibly multiline string to the Portal bridge."
  (send-line (princ-to-string (1+ (count #\Newline value))))
  (send-line value))

(defun frame-in ()
  "Read a length-prefixed Unicode string and its terminating newline."
  (let* ((n (parse-integer (read-line))) (value (make-string n)))
    (unless (= n (read-sequence value *standard-input*)) (error "Incomplete frame"))
    (read-line)
    value))

(defun compile-handler (source)
  "Compile exactly one Common Lisp lambda expression as a turn handler."
  (let ((*read-eval* nil))
    (multiple-value-bind (form end) (read-from-string source)
      (unless (and (consp form) (eq (car form) 'lambda)
                   (null (read-from-string source nil nil :start end)))
        (error "Expected a single lambda expression"))
      (multiple-value-bind (function warnings failure) (compile nil form)
        (declare (ignore warnings))
        (when failure (error "The proposed handler failed to compile"))
        function))))

(defun offer-scene (html)
  "Offer a scene, including from inside a model tool."
  (unless *trial*
    (let ((*standard-output* (or *effect-output* *standard-output*)))
      (send-line "SCENE")
      (frame-out html)))
  "Scene offered")

(defun register-local-tool (name description source)
  "Compile before replacing the named tool. The registry survives in the session core."
  (unless (and (plusp (length description))
               (<= 1 (length name) 64)
               (every (lambda (ch) (find ch "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")) name)
               (not (member name '("add_tool" "run_handler" "show_scene" "revise_handler") :test #'string-equal)))
    (error "Invalid or reserved tool name, or empty description: ~S" name))
  (let ((old (gethash name *local-tools*)))
    (setf (gethash name *local-tools*)
          (make-local-tool :description description :source source
                           :function (if (and old (equal source (local-tool-source old)))
                                         (local-tool-function old)
                                         (compile-handler source)))))
  name)

(defun call-local-tool (name input)
  "Invoke the same saved tool implementation from Lisp that the broker can call."
  (let ((tool (gethash name *local-tools*)))
    (unless tool (error "Unknown tool ~S" name))
    (funcall (local-tool-function tool) input)))

(defun send-tool-list ()
  "Send a stable catalog for the next completion, including source for isolated tests."
  (send-line (princ-to-string (hash-table-count *local-tools*)))
  (dolist (name (sort (loop for k being the hash-keys of *local-tools* collect k) #'string<))
    (let ((tool (gethash name *local-tools*)))
      (frame-out name)
      (frame-out (local-tool-description tool))
      (frame-out (local-tool-source tool)))))

(defun service-tool (operation)
  "Answer one bridge request while a Lisp model call is waiting for its reply."
  (let* ((name (frame-in))
         (input (frame-in))
         (source (when (string= operation "ADD") (frame-in))))
    (handler-case
        (let ((result
                (let* ((*in-tool* t) (*effect-output* *standard-output*)
                       (*standard-output* (make-broadcast-stream))
                       (*standard-input* (make-string-input-stream "")))
                  (cond (source (register-local-tool name input source))
                        ((string= name "run_handler")
                         (unless *agent-handler* (error "The default handler delegates to the model"))
                         (funcall *agent-handler* input))
                        (t (call-local-tool name input))))))
          (check-type result string)
          (send-line "OK")
          (frame-out result))
      (error (e) (send-line "ERROR") (frame-out (princ-to-string e))))))

(defun model-reply (input &optional (instruction ""))
  "Delegate to the broker, servicing its tool calls against this live heap."
  (when (or *trial* *in-tool*) (error "This operation delegates to the model; answer it in the current model round"))
  (send-line "MODEL")
  (frame-out *handler-source*)
  (frame-out input)
  (frame-out instruction)
  (loop for op = (read-line) do
    (cond ((string= op "LIST") (send-tool-list))
          ((member op '("ADD" "CALL") :test #'string=) (service-tool op))
          ((string= op "RETURN")
           (let ((source (frame-in)) (reply (frame-in)))
             (when (plusp (length source))
               (setf *agent-handler* (compile-handler source)
                     *handler-source* source))
             (return reply)))
          (t (error "Unknown model bridge operation ~S" op)))))

(defun try-revision ()
  "Test a prospective function against the saved heap and current tool definitions."
  (let ((*trial* t))
    (handler-case
        (progn
          (loop repeat (parse-integer (read-line)) do
            (register-local-tool (frame-in) (frame-in) (frame-in)))
          (let* ((source (frame-in)) (input (frame-in)) (expected (frame-in))
                 (result (let ((*standard-output* (make-broadcast-stream))
                               (*standard-input* (make-string-input-stream "")))
                           (funcall (compile-handler source) input))))
            (unless (equal result expected) (error "Expected ~S, got ~S" expected result))
            (send-line "PASS")))
      (error (e) (send-line "FAIL") (frame-out (princ-to-string e))))))

(defun inspect-agent-source ()
  "Send the live definitions to the bridge for display without executing them."
  (send-line "SOURCE")
  (frame-out *handler-source*)
  (send-tool-list)
  (frame-in))

(defun agent-turn ()
  "Dispatch one chat or scene input, then persist the heap with its settled Portal history."
  (let* ((session (read-line))
         (input (frame-in))
         (reply (cond ((or (string= input "!source") (eql 0 (search "!source " input)))
                       (inspect-agent-source))
                      ((eql 0 (search "!model " input)) (model-reply (subseq input 7)))
                      (t (funcall (or *agent-handler* #'model-reply) input)))))
    (check-type reply string)
    (send-line "REPLY")
    (frame-out reply)
    (setf *session-id* session *portal-journal* (read-line))
    (sb-ext:save-lisp-and-die (sb-ext:posix-getenv "PROBE_CORE"))))
