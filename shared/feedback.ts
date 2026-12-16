export type FeedbackDocumentField =
  | 'bookTitle'
  | 'author'
  | 'genre'
  | 'style'
  | 'subjectName'
  | 'chapterTitle'
  | 'beats'
  | 'clueTitle'
  | 'relatedSubjects';

export type NarrowStopReason =
  | 'noSafeStep'
  | 'repeatLimit'
  | 'initialLimit'
  | 'inputBlocked'
  | 'retryLimit'
  | 'retryFailed'
  | 'invalidArgumentsLimit'
  | 'invalidStep'
  | 'scopeReadBeforeRegistration'
  | 'scopeRegistrationRefused'
  | 'noProgress';

export type GoalAssetKind = 'outline' | 'subjectDescription' | 'cluePlacement';

export interface FeedbackDetail {
  text: string;
  feedback?: FeedbackMessage;
}

interface FeedbackParams {
  profileModelLimitInvalid: { row: number; detail: FeedbackDetail };
  bookDeleteSessionsFailed: { deleted: number };
  bookDeleteDirectoryFailed: { deleted: number };
  bookDeleteArtifactsFailed: { deleted: number };
  runNarrowChecked: {
    kind: 'run' | 'plan';
    done: number;
    total: number;
    pending: { reference: string; sync?: boolean }[];
  };
  runNarrowNovelChapters: {
    done: number;
    total: number;
    detail?: FeedbackDetail;
    local?: { done: number; total: number; detail: FeedbackDetail };
  };
  goalCatalogChaptersMissing: { chapters: string[] };
  goalRepairNovel: { diagnostic: FeedbackDetail; scope?: string };
  goalRepairReferences: { references: string[] };
  goalChaptersMissing: { chapters: string[] };
  goalAssetsMissing: { essentials: GoalAssetKind[]; references: string[]; count: number };
  goalNextBlankChapter: { chapter: string };
  goalIncomplete: { detail: FeedbackDetail };
  goalActivationRequired: { needsGuide: boolean; action: 'resume' | 'register' };
  runLocalWritePending: { items: { id: string; purpose?: string; sync?: boolean }[]; omitted: number };
  runPlanIncomplete: { items: string[] };
  draftSourceChanged: { document: string };
  runNarrowStopped: { reason: NarrowStopReason; status?: FeedbackDetail };
  runMessagesRetryFailed: { detail: FeedbackDetail };
  runChapterNotSaved: { chapter: string; detail: FeedbackDetail };
  documentFieldRequired: { field: FeedbackDocumentField };
  documentFieldText: { field: FeedbackDocumentField };
  documentFieldIdList: { field: FeedbackDocumentField };
  documentInvalidLink: { name: string };
  documentBrokenReferences: { references: string[] };
  documentChanged: { document: string };
  documentFileChanged: { document: string };
  documentBusyWriting: { document: string; session: string };
  documentBusyPending: { document: string; session: string };
  documentBusyDecision: { document: string; session: string };
  documentInvalidReferences: { document: string; references: string[] };
  documentClueNeedsChapters: { document: string };
  runAttachmentInvalid: { path: string };
  providerHttpAuth: { status: number };
  providerHttpFailed: { status: number };
  aigcModelDownloadHttp: { status: number };
}

type TextFeedbackId =
  | 'aigcModelMismatch'
  | 'aigcModelConnectionTimeout'
  | 'aigcModelConnectionFailed'
  | 'aigcModelTransferFailed'
  | 'aigcModelFileFailed'
  | 'aigcModelLoadFailed'
  | 'aigcModelSaveFailed'
  | 'providerQuotaExhausted'
  | 'runNarrowGoalInactive'
  | 'draftCommitIncomplete'
  | 'runInsertionPartiallySaved'
  | 'runWritingFailed'
  | 'goalCatalogConflict'
  | 'goalCheckDraft'
  | 'goalCheckOriginalCatalog'
  | 'goalInactive'
  | 'draftRequiresNovel'
  | 'draftChapterUnavailable'
  | 'draftAlreadyWritten'
  | 'draftTooLarge'
  | 'draftNoText'
  | 'draftInsertionTooLarge'
  | 'commandGroupStopFailed'
  | 'commandMainExited'
  | 'commandTreeStopTimeout'
  | 'commandTreeCleanupFailed'
  | 'commandTreeStopUnverified'
  | 'commandOutputOpen'
  | 'runContextOverflow'
  | 'requestInvalid'
  | 'backendExited'
  | 'backendUnavailable'
  | 'backendTimeout'
  | 'backendFailed'
  | 'bookTrashConflict'
  | 'bookTrashUnreadable'
  | 'bookTrashPending'
  | 'bookTrashMoveFailed'
  | 'bookTrashRestoreFailed'
  | 'bookTrashNotFound'
  | 'bookDirectoryUnavailable'
  | 'bookDirectoryOpenFailed'
  | 'attachmentUnavailable'
  | 'bookDeleteRecordReadFailed'
  | 'bookDeleteRecordWriteFailed'
  | 'bookDeleteRecordClearFailed'
  | 'bookDeleteRecoveryFailed'
  | 'bookDeleteHistoryUnreadable'
  | 'bookDirectoryOutsideLibrary'
  | 'bookPathOutsideLibrary'
  | 'bookInvalidId'
  | 'credentialInvalid'
  | 'credentialStorageUnavailable'
  | 'credentialEncryptionFailed'
  | 'credentialDecryptionFailed'
  | 'credentialReenter'
  | 'credentialReadFailed'
  | 'profileAddressInvalid'
  | 'profileAddressBase'
  | 'profileFileUnreadable'
  | 'profileDeleteFailed'
  | 'profileSelectSaved'
  | 'profileModelUnavailable'
  | 'profileDuplicateModel'
  | 'profileRequired'
  | 'profileFieldsInvalid'
  | 'profileContextWindowInvalid'
  | 'profileMaxOutputInvalid'
  | 'profileOutputExceedsContext'
  | 'profileProtocolRequired'
  | 'profileMissing'
  | 'profileCheckNeedsModel'
  | 'profileKeyRequired'
  | 'profileProviderInvalid'
  | 'profileOriginChanged'
  | 'documentInvalidId'
  | 'documentInvalidType'
  | 'documentInvalidFormat'
  | 'documentTooLarge'
  | 'markdownTooLarge'
  | 'documentSummaryRequired'
  | 'documentSubjectKindInvalid'
  | 'documentChapterOrderInvalid'
  | 'documentCluePlacementConflict'
  | 'documentFrontmatterMissing'
  | 'documentFrontmatterInvalid'
  | 'documentIdMismatch'
  | 'documentIdImmutable'
  | 'documentNotRegularFile'
  | 'assetDirectoryNotRegular'
  | 'assetDirectoryOutsideBook'
  | 'assetDirectoryUnreadable'
  | 'markdownUnreadable'
  | 'bookUnreadable'
  | 'bookTimeUnavailable'
  | 'outlineDuplicateBeatIds'
  | 'writeDuplicateDocument'
  | 'writeChapterOrderChanged'
  | 'writeProtectedDocument'
  | 'writeCreateFromLibrary'
  | 'writeInvalidPath'
  | 'writeDuplicateBeats'
  | 'writeFailed'
  | 'documentMissing'
  | 'fileChanged'
  | 'memoryFileUnavailable'
  | 'memoryTooLarge'
  | 'runOptionsInvalid'
  | 'runWorkspaceMissing'
  | 'runWorkspaceUnavailable'
  | 'runPromptInvalid'
  | 'runAttachmentReadFailed'
  | 'runTooManyAttachments'
  | 'runSelectWorkspace'
  | 'runSessionMissing'
  | 'runWorkspaceBusy'
  | 'runSessionBusy'
  | 'runSessionDeleting'
  | 'runWorkspaceDeleting'
  | 'runRecoveredInterrupted'
  | 'runExitedIncomplete'
  | 'runStateSaveFailed'
  | 'runPlanInvalid'
  | 'runPlanReceiptSaveFailed'
  | 'runCompactionSaveFailed'
  | 'runToolReceiptSaveFailed'
  | 'runNovelGoalSaveFailed'
  | 'messagesArgumentsMalformed'
  | 'messagesOutputLimit'
  | 'chatOutputLimit'
  | 'providerInvalidToolCall'
  | 'providerStreamUnparseable'
  | 'providerStreamError'
  | 'providerStreamEventInvalid'
  | 'providerToolIndexInvalid'
  | 'providerStreamInterrupted'
  | 'providerToolCallsMissing'
  | 'responsesOutputIncomplete'
  | 'responsesCompletionMissing'
  | 'messagesBlockOrderInvalid'
  | 'messagesOutputIncomplete'
  | 'providerRequestTimeout'
  | 'providerConnectionFailed'
  | 'providerConnectionInterrupted'
  | 'providerConnectionRetryExhausted'
  | 'providerDnsFailed'
  | 'providerCertificateFailed'
  | 'providerRedirectRefused'
  | 'providerDispatchFailed'
  | 'providerStreamMissing'
  | 'providerCredentialExposed'
  | 'providerStreamTimeout'
  | 'providerStreamReadFailed'
  | 'providerNoText'
  | 'providerProbeIncomplete'
  | 'providerProbeToolInvalid'
  | 'providerProbeToolResultMissing'
  | 'providerProbeToolFailed'
  | 'providerRequestFailed'
  | 'runToolBatchInvalid'
  | 'runToolBatchDuplicateId'
  | 'runToolReceiptUncertain'
  | 'runIterationLimit';

export type FeedbackId = TextFeedbackId | keyof FeedbackParams;

export type FeedbackMessage =
  | { id: TextFeedbackId; params?: never }
  | { [Id in keyof FeedbackParams]: { id: Id; params: FeedbackParams[Id] } }[keyof FeedbackParams];

export type FeedbackResource = {
  [Id in FeedbackId]: Id extends keyof FeedbackParams ? (params: FeedbackParams[Id]) => string : string;
};

export interface DiagnosticFeedback {
  scope: string;
  feedback: FeedbackMessage;
}
