import {workbook} from './workbook-rules.js';
import baseline from '../../../fixtures/domain/gaggle-rules.json' with {type:'json'};
import skills from '../../../fixtures/domain/app-skills.json' with {type:'json'};
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
export const appDefaults=createConfigurationSnapshot({type:'builtin-app-defaults-v1',automaticCatalog:true,automaticQuality:true,reviewRequired:true,workbookHash:workbook.hash,baseline,skills:skills.skills});
export const defaultDomainRules=baseline;
export const builtInSkills=skills.skills;
