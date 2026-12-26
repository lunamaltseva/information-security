import type { ColumnSpec } from "../../pipelines/columns";
import { defineForm } from "../define";

const BASELINE_COLUMNS: ColumnSpec[] = [
  { field: "emailAddress", headers: ["Email Address"], parse: "text" },
  { field: "submittedAt",  headers: ["Timestamp"], parse: "date" },
  { field: "projectName",    headers: ["Project Name", "Full name/Name of the project"], parse: "text" },
  { field: "submitterLabel", headers: ["Full name/Name of the project"], parse: "text", optional: true },
  { field: "projectMission", headers: ["In one sentence, describe the mission (purpose) of your project."], parse: "text" },

  { field: "activeTeamMembers",     headers: ["How many team members are actively involved in the project?"], parse: "int" },
  { field: "teamMemberRoles",       headers: ["Briefly describe the roles of the active team members."], parse: "text" },
  { field: "startDate",             headers: ["What is the start date of your project?"], parse: "date" },
  { field: "endDate",               headers: ["What is the end date of your project?"], parse: "date" },
  { field: "targetAudience",        headers: ["Who is your target audience?"], parse: "text" },
  { field: "expectedReach",         headers: ["Approximately how many people do you expect to reach?"], parse: "int" },
  { field: "mainActivities",        headers: ["What are the main activities you plan to implement during the project?"], parse: "text" },
  { field: "anticipatedChallenges", headers: ["What challenges do you anticipate during the implementation of your project?"], parse: "text" },
  { field: "comments",              headers: ["Anything else you would like us to know?"], parse: "text" },
  { field: "adjustedBudgetFormUrl", headers: ["Adjusted Budget Form"], parse: "text" },
];

const REPORT_COLUMNS: ColumnSpec[] = [
  { field: "emailAddress", headers: ["Email Address"], parse: "text" },
  { field: "submittedAt",  headers: ["Timestamp"], parse: "date" },
  { field: "projectName",  headers: ["Project Name"], parse: "text" },

  { field: "targetAudienceEngaged", headers: ["How many members of your target audience are engaging with your project?"], parse: "int" },
  { field: "activePersonnel",       headers: ["How many personnel members are active within the project?"], parse: "int" },
  { field: "milestonesAchieved",    headers: ["What milestones have been achieved?"], parse: "text" },
  { field: "problemsAndSolutions",  headers: ["What are the problems you have encountered and how did you address them?"], parse: "text" },
  { field: "budgetUsed",            headers: ["How much of the budget has already been put into use? (USD)"], parse: "decimal" },
  { field: "comments",              headers: ["Anything else you would like us to know?"], parse: "text" },
];

const SIGNOFF_COLUMNS: ColumnSpec[] = [
  { field: "submittedAt",  headers: ["Timestamp"], parse: "date" },
  { field: "emailAddress", headers: ["Email Address"], parse: "text" },

  { field: "skillsAcquired",        headers: ["In realizing your project, what personal skills have you acquired?"], parse: "text" },
  { field: "aspectsReflection",     headers: ["In the end, what aspects of the project were exciting/upsetting/confusing/etc.?"], parse: "text" },
  { field: "futureVision",          headers: ["Having implemented the project, where do you see it in a year from now?"], parse: "text" },
  { field: "standardsChanged",      headers: ["Have your standards regarding this project changed throughout its implementation?"], parse: "text" },
  { field: "standardsChangeReason", headers: ["What caused your standards to change? (if anything)"], parse: "text" },
  { field: "executiveSummary",      headers: ["Provide an Executive Summary of your project."], parse: "text" },
  { field: "continueWorking",       headers: ["Do you still wish to continue to work on this project, now that it has been completed?"], parse: "bool" },
  { field: "canInstitutionalize",   headers: ["Do you believe your project has the capacity to become institutionalized?"], parse: "bool" },
  { field: "wouldDoDifferently",    headers: ["If you had the chance to implement your project again, what would you do differently?"], parse: "text" },

  { field: "mainChallenges",      headers: ["What were the main challenges you had to face?"], parse: "text" },
  { field: "challengesAddressed", headers: ["How did you address those challenges?"], parse: "text" },

  { field: "targetGroupCondition", headers: ["Describe the condition of your target group after the project had been implemented."], parse: "text" },
  { field: "issuesAddressed",      headers: ["What issues within your projected managed to address?", "What issues within your target group has your projected managed to address?"], parse: "text" },
  { field: "targetGroupImpact",    headers: ["How has your project affected the target group?"], parse: "text" },

  { field: "menAffected",      headers: ["Throughout the project, how many men/boys were affected in the project?"], parse: "int" },
  { field: "womenAffected",    headers: ["Throughout the project, how many women/girls were affected in the project?"], parse: "int" },
  { field: "under18",          headers: ["Of those, how many were below 18 years old?"], parse: "int" },
  { field: "withDisabilities", headers: ["In the target audience, how many people had disabilities?"], parse: "int" },

  { field: "finalTimeline",    headers: ["What does your final project timeline look like?"], parse: "text" },
  { field: "equipmentUsed",    headers: ["List all equipment, supplies, and other items you have utilized to realize the project."], parse: "text" },
  { field: "aucaStudentStaff", headers: ["How many members of your staff were AUCA students?"], parse: "int" },
  { field: "staffList",        headers: ["List the staff members and their roles throughout the project"], parse: "text" },
  { field: "cooperatingOrgs",  headers: ["If any, what individuals or organizations have you cooperated with during the project?"], parse: "text" },

  { field: "additionalSupportReceived", headers: ["Had you gotten any additional funding, equipment, or support?"], parse: "bool" },
  { field: "financialReportingUrl",     headers: ["Financial Report"], parse: "text" },
  { field: "receiptsUrl",               headers: ["Upload a .zip archive containing scanned receipts of all the financial transactions"], parse: "text" },
  { field: "externalHelp",              headers: ["If yes, what external help did you receive?"], parse: "text" },

  { field: "successStory",             headers: ["(Optional) Share your project in the format of a success story!"], parse: "text" },
  { field: "mediaUrl",                 headers: ["Upload photos/videos of your project's implementation."], parse: "text" },
  { field: "monitoringEvaluationUsed", headers: ["What monitoring/evaluation tools have you used in the project?"], parse: "text" },
  { field: "comments",                 headers: ["Any comments?"], parse: "text" },

  { field: "mediaConsent",             headers: ["(Optional) Are you okay with the media and results of your project being featured in materials produced by AUCA CCE?"], parse: "text" },
  { field: "datasetsUrl",              headers: ["(Recommended) Datasets/Transcribed interviews"], parse: "text" },
  { field: "participantsEnjoyed",      headers: ["What were the things participants enjoyed the most?"], parse: "text" },
  { field: "participantsImprovements", headers: ["What were the aspects most often cited as needing improvement?"], parse: "text" },

  { field: "likertLeader",             headers: ["How confident are you in being a leader?"], parse: "likert" },
  { field: "likertCivicUnderstanding", headers: ["How confident are you in your understanding the essence of civic engagement?"], parse: "likert" },
  { field: "likertMotivation",         headers: ["How motivated are you to continue engaging with your target audience?"], parse: "likert" },
  { field: "likertTimeManagement",     headers: ["I was able to effectively manage my time"], parse: "likert" },
  { field: "likertResilience",         headers: ["I stayed resilient and took time to practice self-care"], parse: "likert" },
  { field: "likertCommunication",      headers: ["I consider myself an excellent communicator"], parse: "likert" },
  { field: "likertTeamwork",           headers: ["I was able to deliver results when working in a team"], parse: "likert" },
  { field: "likertPositiveImpact",     headers: ["The project left a positive impact on its target audience"], parse: "likert" },
  { field: "likertObjectivesMet",      headers: ["I believe the project was successful in achieving its objectives"], parse: "likert" },
  { field: "likertEnjoyedTargetGroup", headers: ["I enjoyed working with the target group"], parse: "likert" },
  { field: "likertParticipantRating",  headers: ["How did the participants/volunteers evaluate the overall execution of the project"], parse: "likert" },
];

const IMPACT_COLUMNS: ColumnSpec[] = [
  { field: "submittedAt",  headers: ["Timestamp"], parse: "date" },
  { field: "emailAddress", headers: ["Email Address"], parse: "text" },

  { field: "assessmentUrl",    headers: ["Medium-Term Impact Assessment"], parse: "text" },
  { field: "executiveSummary", headers: ["Interpret the data, and provide an Executive Summary of the Medium-Term Impact of your project."], parse: "text" },
  { field: "dataPoints",       headers: ["What data points illustrate the medium-term impact of the project?"], parse: "text" },
  { field: "didWell",          headers: ["What things did the project do extremely well?"], parse: "text" },
  { field: "wouldChange",      headers: ["If you had the chance to go back now, what, if anything, would you change?"], parse: "text" },
  { field: "partnerships",     headers: ["If any, what partnerships have you forged since the completion of the project?"], parse: "text" },
  { field: "comments",         headers: ["Anything else you would like us to know?"], parse: "text" },

  { field: "audienceInitiatives", headers: ["Some members of my audience have started their own initiatives connected to my project"], parse: "bool" },
  { field: "stillMotivated",      headers: ["Are you still motivated to continue your project?"], parse: "bool" },
  { field: "sustainable",         headers: ["Do you believe your project is capable of being sustainable and recurrent?"], parse: "bool" },

  { field: "likertLastingImpact", headers: ["The data shows that the project left a lasting positive impact on its target audience"], parse: "likert" },
  { field: "likertObjectivesMet", headers: ["I believe the project has been successful in achieving its objectives"], parse: "likert" },
];

export interface BaselineAnswers {
  projectName:           string | null;
  submitterLabel:        string | null;
  projectMission:        string | null;
  activeTeamMembers:     number | null;
  teamMemberRoles:       string | null;
  startDate:             Date | null;
  endDate:               Date | null;
  targetAudience:        string | null;
  expectedReach:         number | null;
  mainActivities:        string | null;
  anticipatedChallenges: string | null;
  comments:              string | null;
  adjustedBudgetFormUrl: string | null;
}

export interface ReportAnswers {
  projectName:           string | null;
  targetAudienceEngaged: number | null;
  activePersonnel:       number | null;
  milestonesAchieved:    string | null;
  problemsAndSolutions:  string | null;
  budgetUsed:            number | null;
  comments:              string | null;
}

export interface SignoffAnswers {
  skillsAcquired:            string | null;
  aspectsReflection:         string | null;
  futureVision:              string | null;
  standardsChanged:          string | null;
  standardsChangeReason:     string | null;
  executiveSummary:          string | null;
  continueWorking:           boolean | null;
  canInstitutionalize:       boolean | null;
  wouldDoDifferently:        string | null;
  mainChallenges:            string | null;
  challengesAddressed:       string | null;
  targetGroupCondition:      string | null;
  issuesAddressed:           string | null;
  targetGroupImpact:         string | null;
  targetGroupExperience?:    string | null;
  menAffected:               number | null;
  womenAffected:             number | null;
  under18:                   number | null;
  withDisabilities:          number | null;
  finalTimeline:             string | null;
  equipmentUsed:             string | null;
  aucaStudentStaff:          number | null;
  staffList:                 string | null;
  cooperatingOrgs:           string | null;
  additionalSupportReceived: boolean | null;
  financialReportingUrl:     string | null;
  receiptsUrl:               string | null;
  externalHelp:              string | null;
  successStory:              string | null;
  mediaUrl:                  string | null;
  monitoringEvaluationUsed:  string | null;
  comments:                  string | null;
  mediaConsent:              string | null;
  datasetsUrl:               string | null;
  participantsEnjoyed:       string | null;
  participantsImprovements:  string | null;
  likertLeader:              number | null;
  likertCivicUnderstanding:  number | null;
  likertMotivation:          number | null;
  likertTimeManagement:      number | null;
  likertResilience:          number | null;
  likertCommunication:       number | null;
  likertTeamwork:            number | null;
  likertPositiveImpact:      number | null;
  likertObjectivesMet:       number | null;
  likertEnjoyedTargetGroup:  number | null;
  likertParticipantRating:   number | null;
}

export interface ImpactAnswers {
  assessmentUrl:       string | null;
  executiveSummary:    string | null;
  dataPoints:          string | null;
  didWell:             string | null;
  wouldChange:         string | null;
  partnerships:        string | null;
  comments:            string | null;
  audienceInitiatives: boolean | null;
  stillMotivated:      boolean | null;
  sustainable:         boolean | null;
  likertLastingImpact: number | null;
  likertObjectivesMet: number | null;
}

export const baselineForm = defineForm<BaselineAnswers>({
  key: "baseline", label: "Baseline", color: "#005ea5", order: 1, recurring: false,
  tab: "Baseline Responses",
  columns: BASELINE_COLUMNS,
  roles: { projectName: "projectName", startDate: "startDate", endDate: "endDate", attachment: "adjustedBudgetFormUrl" },
  stage: "starts",
  keep: "response",
});

export const reportForm = defineForm<ReportAnswers>({
  key: "report", label: "Report", color: "#16a34a", order: 2, recurring: true,
  tab: "Report Responses",
  columns: REPORT_COLUMNS,
  roles: { projectName: "projectName" },
  stage: "progress",
  keep: "response",
});

export const signoffForm = defineForm<SignoffAnswers>({
  key: "signoff", label: "Sign-off", color: "#7c3aed", order: 3, recurring: false,
  tab: "Sign-off Responses",
  columns: SIGNOFF_COLUMNS,
  roles: { attachment: "financialReportingUrl" },
  stage: "completes",
  keep: "response",
});

export const impactForm = defineForm<ImpactAnswers>({
  key: "impact", label: "Impact", color: "#c2a85b", order: 4, recurring: false,
  tab: "Impact Responses",
  columns: IMPACT_COLUMNS,
  roles: { attachment: "assessmentUrl" },
  stage: null,
  keep: "response",
});

export const SIDP_FORMS = [baselineForm, reportForm, signoffForm, impactForm];
