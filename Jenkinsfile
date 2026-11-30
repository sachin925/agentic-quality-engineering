// Jenkins job "demo-shop-e2e". Stage 8 of the pipeline reads this job's results
// (jenkins_get_build / jenkins_test_report / jenkins_console_log).
pipeline {
  agent { docker { image 'mcr.microsoft.com/playwright:v1.65.1-noble' } }
  parameters {
    string(name: 'BRANCH', defaultValue: 'main', description: 'Branch to test, e.g. qa/DEMO-101')
    string(name: 'BUG', defaultValue: '', description: 'Planted bugs to enable in the demo app (see app/bugs.md)')
  }
  options { timeout(time: 20, unit: 'MINUTES') }
  stages {
    stage('Checkout') { steps { git branch: params.BRANCH, url: env.GIT_URL ?: scm.userRemoteConfigs[0].url } }
    stage('Install') { steps { sh 'npm ci' } }
    stage('E2E') {
      steps { sh 'BUG="$BUG" CI=1 npx playwright test --retries=1 || true' }
    }
  }
  post {
    always {
      junit testResults: '.pw-output/junit.xml', allowEmptyResults: false
      archiveArtifacts artifacts: 'playwright-report/**, .pw-output/artifacts/**', allowEmptyArchive: true
    }
  }
}
